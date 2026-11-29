<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { RefreshCw, Search, Settings2 } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import RefGlyph from "@/components/common/RefGlyph.vue";
import { useBranchesStore } from "@/stores/branchesStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useChangesStore } from "@/stores/changesStore";
import { useLogStore } from "@/stores/logStore";
import { openDialog, useDialogState } from "@/composables/useDialog";
import { toast } from "@/composables/useToast";
import ConfirmDialog from "@/components/common/ConfirmDialog.vue";
import NewBranchDialog from "./NewBranchDialog.vue";
import RenameBranchDialog from "./RenameBranchDialog.vue";
import CompareBranchesDialog from "./CompareBranchesDialog.vue";
import CreateTagDialog from "./CreateTagDialog.vue";
import VirtualList from "@/components/common/VirtualList.vue";
import { branchListRows, type BranchListRow } from "./branchListRows";
import type { RefEntry } from "@/lib/backend";
import { runAction } from "@/actions";
import type { ActionContext } from "@/actions";
import { useRewriteStore } from "@/stores/rewriteStore";
import { useSyncStore } from "@/stores/syncStore";
import { formatErrorMessage } from "@/lib/errors";
import { writeClipboardText } from "@/lib/clipboard";
import { markContextHandled } from "@/lib/contextMenu";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import { useRepositoryAction } from "@/composables/useRepositoryAction";

const { t } = useI18n();
const branches = useBranchesStore();
const settings = useSettingsStore();
const workspace = useWorkspaceStore();
const changes = useChangesStore();
const log = useLogStore();
const rewrite = useRewriteStore();
const sync = useSyncStore();

const menuFor = ref<RefEntry | null>(null);
const menuPos = ref({ x: 0, y: 0 });
const captureAction = useRepositoryAction(() => {
  closeMenu();
  branches.closePopup();
});
const dialog = useDialogState();
watch(
  dialog,
  (current) => {
    if (current) {
      branches.closePopup();
      closeMenu();
    }
  },
  { immediate: true },
);

function openRefMenu(entry: RefEntry | null, e: MouseEvent) {
  if (!entry) return;
  markContextHandled(e);
  menuPos.value = { x: e.clientX, y: e.clientY };
  menuFor.value = entry;
}

function closeMenu() {
  menuFor.value = null;
}

const actionCtx = computed<ActionContext>(() => ({
  repoIds: workspace.toplevel ? [workspace.toplevel] : [],
  selection: {},
  source: "popup",
  place: "BranchesPopup",
  folderPath: workspace.folderPath,
}));

async function runPopupAction(id: string) {
  branches.closePopup();
  await runAction(id, actionCtx.value);
}
const groupByDir = computed(() => settings.settings?.git?.groupBranchesByDirectory ?? true);
const showRecent = computed(() => settings.settings?.git?.showRecentBranches ?? true);
const showTags = computed(() => settings.settings?.git?.showTags ?? true);

const rows = computed(() =>
  branchListRows(
    branches.filteredLocal,
    branches.filteredRemote,
    branches.filteredTags,
    groupByDir.value,
    showTags.value,
    showRecent.value ? (branches.refs?.recent ?? []) : [],
  ),
);
const rowKey = (row: BranchListRow) => row.key;
const list = ref<{ scrollToIndex: (index: number) => void } | null>(null);
watch(
  () => branches.search,
  () => list.value?.scrollToIndex(0),
  { flush: "post" },
);

onMounted(() => {
  void branches.refresh();
});

watch(
  () => branches.popupOpen,
  (open) => {
    if (open) void branches.refresh();
  },
);

async function afterBranchChange(source: ReturnType<typeof captureAction>) {
  if (!source.current()) return;
  await changes.refresh();
  if (!source.current()) return;
  await log.load(true);
  if (!source.current()) return;
  await branches.refresh();
}

async function onCheckout(entry: RefEntry) {
  const source = captureAction();
  if (!source.current()) return;
  try {
    if ((await branches.checkout(entry)) === false) return;
    if (!source.current()) return;
    toast({ title: t("branches.checkedOut", { name: entry.name }) });
    branches.closePopup();
  } catch (e) {
    if (!source.current()) return;
    toast({ title: t("branches.checkoutFailed"), description: formatErrorMessage(e) });
  }
}

async function onNewBranch() {
  await onNewBranchFromPoint(branches.refs?.current ?? "HEAD");
}

async function onNewBranchFrom(entry: RefEntry) {
  const start =
    entry.kind === "tag" ? entry.fullName : entry.kind === "remoteBranch" ? entry.name : entry.name;
  await onNewBranchFromPoint(start);
}

async function onNewBranchFromPoint(start: string) {
  const source = captureAction();
  if (!source.current()) return;
  const result = await openDialog<{
    name: string;
    checkout: boolean;
    force: boolean;
  } | null>(NewBranchDialog, { startPoint: start });
  if (!result?.name || !source.current()) return;
  try {
    await branches.createBranch(result.name, start, result.checkout, result.force);
    if (!source.current()) return;
    toast({ title: `Created ${result.name}` });
    await afterBranchChange(source);
  } catch (e) {
    if (!source.current()) return;
    toast({ title: "Create branch failed", description: formatErrorMessage(e) });
  }
}

async function onRename(entry: RefEntry) {
  const source = captureAction();
  if (!source.current()) return;
  const result = await openDialog<{
    newName: string;
    unsetUpstream: boolean;
  } | null>(RenameBranchDialog, {
    oldName: entry.name,
    hasUpstream: !!entry.upstream,
  });
  if (!result?.newName || !source.current()) return;
  try {
    await branches.renameBranch(entry.name, result.newName, result.unsetUpstream);
    if (!source.current()) return;
    toast({ title: `Renamed to ${result.newName}` });
    await afterBranchChange(source);
  } catch (e) {
    if (!source.current()) return;
    toast({ title: "Rename failed", description: formatErrorMessage(e) });
  }
}

async function onDelete(entry: RefEntry) {
  const source = captureAction();
  if (!source.current()) return;
  const ok = await openDialog<boolean>(ConfirmDialog, {
    title: `Delete branch '${entry.name}'?`,
    message: "Not fully merged branches can be restored from the notification.",
    confirmLabel: "Delete",
    destructive: true,
  });
  if (!ok || !source.current()) return;
  try {
    const sha = await branches.deleteBranch(entry.name, true);
    if (!source.current()) return;
    toast({
      title: `Deleted ${entry.name}`,
      description: sha ? `Restore available (${sha.slice(0, 7)})` : undefined,
      persistent: true,
    });
    await afterBranchChange(source);
  } catch (e) {
    if (!source.current()) return;
    toast({ title: "Delete failed", description: formatErrorMessage(e) });
  }
}

async function onCompare(entry: RefEntry) {
  const current = branches.refs?.current ?? "HEAD";
  await openDialog(CompareBranchesDialog, {
    left: current,
    right: entry.name,
  });
}

async function onCopy(entry: RefEntry) {
  await writeClipboardText(entry.name);
  toast({ title: `Copied '${entry.name}'` });
}

async function onFetch() {
  try {
    const summary = await branches.fetch();
    if (summary) toast({ title: summary.message || "Fetched" });
  } catch {
    // Toast already shown by branchesStore.
  }
}

async function onNewTag() {
  const source = captureAction();
  if (!source.current()) return;
  await openDialog(CreateTagDialog, {
    target: branches.refs?.current ?? "HEAD",
  });
  if (source.current()) await branches.refresh();
}

async function onMergeIntoCurrent(entry: RefEntry) {
  const source = captureAction();
  if (!source.current()) return;
  await rewrite.merge({ branches: [entry.name] });
  await afterBranchChange(source);
  if (source.current()) branches.closePopup();
}

async function onRebaseCurrentOnto(entry: RefEntry) {
  const source = captureAction();
  if (!source.current()) return;
  await rewrite.rebase({ upstream: entry.name });
  await afterBranchChange(source);
  if (source.current()) branches.closePopup();
}

async function onCheckoutAndRebase(entry: RefEntry) {
  const source = captureAction();
  if (!source.current()) return;
  const current = branches.refs?.current;
  if (!current) return;
  // git rebase <current> <entry> checks out entry and rebases onto current
  await rewrite.rebase({ upstream: current, branch: entry.name });
  await afterBranchChange(source);
  if (source.current()) branches.closePopup();
}

async function onPullUsing(entry: RefEntry, rebase: boolean) {
  const source = captureAction();
  if (!source.current()) return;
  const parts = entry.name.split("/");
  const remote = parts[0] ?? "origin";
  const branch = parts.slice(1).join("/") || entry.name;
  await sync.pull({ remote, branch, rebase });
  await afterBranchChange(source);
  if (source.current()) branches.closePopup();
}
</script>

<template>
  <div
    v-if="branches.popupOpen"
    class="fixed inset-0 z-[60] flex items-start justify-center bg-black/30 p-4 pt-[12vh]"
    @click.self="branches.closePopup()"
    @keydown.esc="branches.closePopup()"
  >
    <div
      class="flex max-h-[70vh] w-full max-w-lg flex-col overflow-hidden rounded-lg border bg-popover shadow-lg ring-1 ring-foreground/10"
      role="dialog"
      aria-label="Branches"
    >
      <div class="flex items-center gap-2 border-b px-3 py-2">
        <label
          class="branch-search flex min-w-0 flex-1 items-center gap-2 rounded-md border border-input bg-background/40 px-2.5 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/30"
        >
          <Search class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            v-model="branches.search"
            class="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            placeholder="Search branches…"
            aria-label="Search branches"
            autofocus
          />
        </label>
        <Button variant="ghost" size="icon" title="Fetch" @click="onFetch">
          <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': branches.loading }" />
        </Button>
        <Button variant="ghost" size="icon" title="Branch display options" disabled>
          <Settings2 class="h-3.5 w-3.5" />
        </Button>
      </div>

      <div class="flex flex-wrap gap-1 border-b px-2 py-1.5">
        <Button size="xs" variant="ghost" @click="runPopupAction('Vcs.UpdateProject')"
          >Update Project…</Button
        >
        <Button size="xs" variant="ghost" @click="runPopupAction('CheckinProject')">Commit…</Button>
        <Button size="xs" variant="ghost" @click="runPopupAction('Git.Push')">Push…</Button>
        <Button size="xs" variant="ghost" @click="onNewBranch">New Branch…</Button>
        <Button size="xs" variant="ghost" @click="onNewTag">New Tag…</Button>
        <Button size="xs" variant="ghost" @click="runPopupAction('Git.Configure.Remotes')"
          >Remotes…</Button
        >
      </div>

      <VirtualList
        ref="list"
        :items="rows"
        :item-height="28"
        :get-key="rowKey"
        :preserve-scroll-anchor="true"
        recycle-keys
        class="branch-list min-w-0 text-sm"
        :style="{ height: `${Math.min(rows.length * 28, 480)}px`, maxHeight: 'calc(70vh - 112px)' }"
      >
        <template #default="{ item: row }">
          <div
            v-if="row.kind === 'header'"
            class="flex h-full items-center px-3 text-[11px] font-medium uppercase text-muted-foreground"
          >
            {{ t(`branches.${row.section}`) }}
          </div>
          <div
            v-else-if="row.kind === 'folder'"
            class="flex h-full min-w-0 items-center pr-2 text-[11px] text-muted-foreground"
            :style="{ paddingLeft: `${12 + Math.min(row.depth, 6) * 12}px` }"
            :title="row.title"
          >
            <span class="truncate">{{ row.label }}/</span>
          </div>
          <div
            v-else-if="row.kind === 'ref'"
            class="mx-1 flex h-full min-w-0 items-center gap-1.5 rounded pr-2 text-left hover:bg-accent"
            :style="{ paddingLeft: `${8 + Math.min(row.depth, 6) * 12}px` }"
            :class="{ 'font-medium': row.entry.isHead }"
            @contextmenu="openRefMenu(row.entry, $event)"
          >
            <button
              v-if="row.section === 'local'"
              type="button"
              class="shrink-0 rounded py-1 text-muted-foreground hover:text-warning focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              :aria-label="t('branches.toggleFavorite', { name: row.entry.name })"
              :aria-pressed="row.entry.isFavorite"
              @click.stop="$event.detail < 2 && branches.toggleFavorite(row.entry)"
            >
              <RefGlyph kind="star" :active="row.entry.isFavorite" />
            </button>
            <button
              type="button"
              class="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              :aria-label="row.entry.name"
              :title="row.entry.name"
              @click="$event.detail < 2 && onCheckout(row.entry)"
            >
              <RefGlyph :kind="row.entry.kind === 'tag' ? 'tag' : 'branch'" />
              <span class="min-w-0 flex-1 truncate">{{ row.label }}</span>
              <span
                v-if="row.entry.isHead && row.section === 'local'"
                class="rounded bg-muted px-1 text-[10px]"
                >HEAD</span
              >
              <span
                v-if="row.section === 'local'"
                class="shrink-0 text-[10px] text-muted-foreground"
              >
                <template v-if="row.entry.behind">↓{{ row.entry.behind }}</template>
                <template v-if="row.entry.ahead">↑{{ row.entry.ahead }}</template>
              </span>
            </button>
          </div>
          <div v-else class="flex h-full items-center px-3 text-[11px] text-muted-foreground">
            {{ t("branches.noRemotes") }}
          </div>
        </template>
      </VirtualList>

      <ContextMenuSurface
        :open="!!menuFor"
        :anchor-x="menuPos.x"
        :anchor-y="menuPos.y"
        :width="260"
        :estimated-height="320"
        @close="closeMenu"
      >
        <template v-if="menuFor">
          <button
            role="menuitem"
            type="button"
            class="block w-full rounded px-2 py-1 text-left text-sm hover:bg-accent"
            @click="
              onCheckout(menuFor);
              closeMenu();
            "
          >
            {{ t("branches.checkout") }}
          </button>
          <button
            role="menuitem"
            type="button"
            class="block w-full rounded px-2 py-1 text-left text-sm hover:bg-accent"
            @click="
              onNewBranchFrom(menuFor);
              closeMenu();
            "
          >
            {{ t("branches.newBranchFrom", { name: menuFor.name }) }}
          </button>
          <button
            role="menuitem"
            v-if="menuFor.kind === 'localBranch'"
            type="button"
            class="block w-full rounded px-2 py-1 text-left text-sm hover:bg-accent"
            @click="
              onRename(menuFor);
              closeMenu();
            "
          >
            {{ t("branches.rename") }}
          </button>
          <button
            role="menuitem"
            v-if="!menuFor.isHead"
            type="button"
            class="block w-full rounded px-2 py-1 text-left text-sm hover:bg-accent"
            @click="
              onMergeIntoCurrent(menuFor);
              closeMenu();
            "
          >
            {{ t("branches.mergeIntoCurrent", { name: menuFor.name }) }}
          </button>
          <button
            role="menuitem"
            v-if="!menuFor.isHead"
            type="button"
            class="block w-full rounded px-2 py-1 text-left text-sm hover:bg-accent"
            @click="
              onRebaseCurrentOnto(menuFor);
              closeMenu();
            "
          >
            {{ t("branches.rebaseOnto", { name: menuFor.name }) }}
          </button>
          <button
            role="menuitem"
            v-if="menuFor.kind === 'localBranch' && !menuFor.isHead"
            type="button"
            class="block w-full rounded px-2 py-1 text-left text-sm hover:bg-accent"
            @click="
              onCheckoutAndRebase(menuFor);
              closeMenu();
            "
          >
            {{ t("branches.checkoutAndRebase") }}
          </button>
          <button
            role="menuitem"
            v-if="menuFor.kind === 'localBranch'"
            type="button"
            class="block w-full rounded px-2 py-1 text-left text-sm hover:bg-accent"
            @click="
              runPopupAction('Git.Push');
              closeMenu();
            "
          >
            {{ t("branches.push") }}
          </button>
          <button
            role="menuitem"
            v-if="menuFor.kind === 'remoteBranch'"
            type="button"
            class="block w-full rounded px-2 py-1 text-left text-sm hover:bg-accent"
            @click="
              onPullUsing(menuFor, false);
              closeMenu();
            "
          >
            {{ t("branches.pullMerge") }}
          </button>
          <button
            role="menuitem"
            v-if="menuFor.kind === 'remoteBranch'"
            type="button"
            class="block w-full rounded px-2 py-1 text-left text-sm hover:bg-accent"
            @click="
              onPullUsing(menuFor, true);
              closeMenu();
            "
          >
            {{ t("branches.pullRebase") }}
          </button>
          <button
            role="menuitem"
            type="button"
            class="block w-full rounded px-2 py-1 text-left text-sm hover:bg-accent"
            @click="
              onCompare(menuFor);
              closeMenu();
            "
          >
            {{ t("branches.compareWithCurrent") }}
          </button>
          <button
            role="menuitem"
            type="button"
            class="block w-full rounded px-2 py-1 text-left text-sm hover:bg-accent"
            @click="
              onCopy(menuFor);
              closeMenu();
            "
          >
            {{ t("branches.copyName") }}
          </button>
          <button
            role="menuitem"
            v-if="menuFor.kind === 'localBranch' && !menuFor.isHead"
            type="button"
            class="block w-full rounded px-2 py-1 text-left text-sm text-destructive hover:bg-accent"
            @click="
              onDelete(menuFor);
              closeMenu();
            "
          >
            {{ t("branches.delete") }}
          </button>
          <button
            role="menuitem"
            type="button"
            class="block w-full rounded px-2 py-1 text-left text-sm hover:bg-accent"
            @click="closeMenu()"
          >
            {{ t("common.close") }}
          </button>
        </template>
      </ContextMenuSurface>

      <div class="border-t px-3 py-1.5 text-[11px] text-muted-foreground">
        {{ workspace.repoPath ?? "No repository" }}
      </div>
    </div>
  </div>
</template>
