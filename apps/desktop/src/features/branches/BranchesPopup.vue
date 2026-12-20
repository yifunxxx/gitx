<script setup lang="ts">
import BranchSync from "@/features/branches/BranchSync.vue";
import GlassMaterial from "@/components/glass/GlassMaterial.vue";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import {
  ArrowDownLeft, ArrowUpRight, ChevronRight, FolderGit2, GitBranch,
  GitCompareArrows, GitCommitHorizontal, Plus, RefreshCw, Search, Settings2, Tag,
} from "@lucide/vue";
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
import CheckoutRevisionDialog from "./CheckoutRevisionDialog.vue";
import VirtualList from "@/components/common/VirtualList.vue";
import { branchListRows, type BranchListRow } from "./branchListRows";
import { currentRevision } from "./refTargets";
import { notifyBranchDeleted } from "./branchRestoreToast";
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
import { handleDialogEscape } from "@/lib/dialogKeyboard";
import { useBranchListKeyboard, type BranchListHandle } from "./useBranchListKeyboard";

const { t } = useI18n();
const branches = useBranchesStore();
const fetchLabel = computed(() => t(branches.fetching ? "branches.fetching" : "branches.fetch"));
const settings = useSettingsStore();
const workspace = useWorkspaceStore();
const changes = useChangesStore();
const log = useLogStore();
const rewrite = useRewriteStore();
const sync = useSyncStore();

const menuFor = ref<RefEntry | null>(null);
const menuPos = ref({ x: 0, y: 0 });
const panel = ref<HTMLElement | null>(null);
const searchInput = ref<HTMLInputElement | null>(null);
const menuFirstItem = ref<HTMLButtonElement | null>(null);
let previousFocus: HTMLElement | null = null;
const anchor = ref<{ x: number; y: number } | null>(null);
const panelStyle = computed(() => anchor.value ? {
  "--branch-anchor-x": `${anchor.value.x}px`,
  "--branch-anchor-y": `${anchor.value.y}px`,
} : undefined);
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
  // Restore the popup opener before DialogHost captures its return target.
  { immediate: true, flush: "sync" },
);

function openRefMenu(entry: RefEntry | null, e: MouseEvent) {
  if (!entry) return;
  markContextHandled(e);
  menuPos.value = { x: e.clientX, y: e.clientY };
  menuFor.value = entry;
}

function openRowActions(entry: RefEntry, event: MouseEvent | KeyboardEvent) {
  if (!(event.currentTarget instanceof HTMLElement)) return;
  if (event instanceof KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229 || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
  }
  const rect = (event.currentTarget.closest("[data-branch-key]") ?? event.currentTarget).getBoundingClientRect();
  menuPos.value = { x: rect.right, y: rect.top };
  menuFor.value = entry;
}

function closeMenu() {
  menuFor.value = null;
}

function available(element: HTMLElement) {
  if (
    !element.isConnected ||
    element.matches(":disabled") ||
    element.getAttribute("aria-disabled") === "true"
  )
    return false;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node.hidden || node.hasAttribute("inert") || node.getAttribute("aria-hidden") === "true")
      return false;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

function endFocusSession() {
  const active = document.activeElement;
  const menu = menuFirstItem.value?.closest('[role="menu"]');
  if (
    previousFocus &&
    available(previousFocus) &&
    (active === document.body ||
      (active && (panel.value?.contains(active) || menu?.contains(active))))
  )
    previousFocus.focus({ preventScroll: true });
  previousFocus = null;
  closeMenu();
}

watch(
  () => branches.popupOpen,
  (open) => {
    if (!open) {
      endFocusSession();
      return;
    }
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const rect = document.getElementById("gitx-branch-picker")?.getBoundingClientRect();
    anchor.value = rect ? { x: rect.left, y: rect.bottom + 4 } : null;
  },
  { immediate: true, flush: "sync" },
);
watch(
  searchInput,
  (input) => {
    if (
      input &&
      branches.popupOpen &&
      (document.activeElement === previousFocus || document.activeElement === document.body)
    )
      input.focus({ preventScroll: true });
  },
  { flush: "post" },
);
onBeforeUnmount(endFocusSession);

function onTab(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return;
  const root = panel.value;
  if (
    !root ||
    !(event.target instanceof Element) ||
    event.target.closest('[role="dialog"], [role="menu"]') !== root
  )
    return;
  const items = Array.from(
    root.querySelectorAll<HTMLElement>('button, input:not([type="hidden"]), [tabindex]'),
  ).filter((item) => item.tabIndex >= 0 && available(item));
  const first = items[0];
  const last = items.at(-1);
  if (
    !items.includes(document.activeElement as HTMLElement) ||
    document.activeElement === (event.shiftKey ? first : last)
  ) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus({ preventScroll: true });
  }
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
const upstream = computed(() => branches.refs?.local.find((entry) => entry.isHead)?.upstream);
async function showDivergence() {
  const right = upstream.value;
  if (!right) return;
  await openDialog(CompareBranchesDialog, { left: currentRevision(branches.refs), right });
}
async function checkoutRevision() {
  const source = captureAction();
  if (!source.current()) return;
  const revision = await openDialog<string>(CheckoutRevisionDialog);
  if (revision && source.current() && await branches.checkoutRevision(revision) && source.current()) {
    toast({ title: t("branches.checkedOut", { name: revision }) });
  }
}
const actionGroups = computed(() => {
  const query = branches.search.trim().toLocaleLowerCase();
  const groups = [
    [
      { label: t("branches.updateProject"), icon: ArrowDownLeft, run: () => runPopupAction("Vcs.UpdateProject"), disabled: sync.updating },
      { label: t("branches.commit"), icon: GitCommitHorizontal, run: () => runPopupAction("CheckinProject") },
      { label: t("branches.push"), icon: ArrowUpRight, run: () => runPopupAction("Git.Push") },
      { label: t("branches.incomingOutgoing"), icon: GitCompareArrows, run: showDivergence, disabled: !upstream.value },
    ],
    [
      { label: t("worktrees.new"), icon: FolderGit2, run: () => runPopupAction("Git.CreateNewWorkingTree") },
      { label: t("branches.newBranch"), icon: Plus, run: onNewBranch },
      { label: t("branches.checkoutRevision"), icon: GitBranch, run: checkoutRevision, disabled: branches.checkingOut },
      { label: t("branches.newTag"), icon: Tag, run: onNewTag },
      { label: t("branches.remotes"), icon: Settings2, run: () => runPopupAction("Git.Configure.Remotes") },
    ],
  ];
  return groups.map((group) => group.filter(({ label }) => label.toLocaleLowerCase().includes(query)));
});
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
const list = ref<BranchListHandle | null>(null);
const { onFocusIn, onListKeydown, onSearchKeydown } = useBranchListKeyboard(
  rows, list, searchInput, captureAction, (entry, point) => {
    menuPos.value = point;
    menuFor.value = entry;
  },
);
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

defineExpose({ onNewBranch });
async function onNewBranch() {
  await onNewBranchFromPoint(currentRevision(branches.refs));
}

async function onNewBranchFrom(entry: RefEntry) {
  const start = entry.fullName;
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
    toast({ title: t("branches.created", { name: result.name }) });
    await afterBranchChange(source);
  } catch (e) {
    if (!source.current()) return;
    toast({ title: t("branches.createFailed"), description: formatErrorMessage(e) });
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
    toast({ title: t("branches.renamed", { name: result.newName }) });
    await afterBranchChange(source);
  } catch (e) {
    if (!source.current()) return;
    toast({ title: t("branches.renameFailed"), description: formatErrorMessage(e) });
  }
}

async function onDelete(entry: RefEntry) {
  const source = captureAction();
  if (!source.current()) return;
  const ok = await openDialog<boolean>(ConfirmDialog, {
    title: t("branches.deleteConfirm", { name: entry.name }),
    message: t("branches.deleteHint"),
    confirmLabel: t("branches.delete"),
    destructive: true,
  });
  if (!ok || !source.current()) return;
  try {
    const sha = await branches.deleteBranch(entry.name, true);
    if (!source.current()) return;
    notifyBranchDeleted(entry.name, sha);
    await afterBranchChange(source);
  } catch (e) {
    if (!source.current()) return;
    toast({ title: t("branches.deleteFailed"), description: formatErrorMessage(e) });
  }
}

async function onCompare(entry: RefEntry) {
  await openDialog(CompareBranchesDialog, {
    left: currentRevision(branches.refs),
    right: entry.fullName,
  });
}

async function onCopy(entry: RefEntry) {
  await writeClipboardText(entry.name);
  toast({ title: t("branches.copied", { name: entry.name }) });
}

async function onFetch() {
  try {
    const summary = await branches.fetch();
    if (summary) toast({ title: summary.message || t("branches.fetched") });
  } catch {
    // Toast already shown by branchesStore.
  }
}

async function onNewTag() {
  const source = captureAction();
  if (!source.current()) return;
  await openDialog(CreateTagDialog, {
    target: currentRevision(branches.refs),
  });
  if (source.current()) await branches.refresh();
}

async function onMergeIntoCurrent(entry: RefEntry) {
  const source = captureAction();
  if (!source.current()) return;
  await rewrite.merge({ branches: [entry.fullName] });
  await afterBranchChange(source);
  if (source.current()) branches.closePopup();
}

async function onRebaseCurrentOnto(entry: RefEntry) {
  const source = captureAction();
  if (!source.current()) return;
  await rewrite.rebase({ upstream: entry.fullName });
  await afterBranchChange(source);
  if (source.current()) branches.closePopup();
}

async function onCheckoutAndRebase(entry: RefEntry) {
  const source = captureAction();
  if (!source.current()) return;
  const current = branches.refs?.current;
  if (!current) return;
  // git rebase <current> <entry> checks out entry and rebases onto current
  await rewrite.rebase({ upstream: currentRevision(branches.refs), branch: entry.name });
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
    class="fixed inset-0 z-[60]"
    @click.self="branches.closePopup()"
    @keydown.esc="handleDialogEscape($event, branches.closePopup)"
    @keydown.tab="onTab"
  >
    <div
      data-gitx-glass="dialog"
      ref="panel"
      class="branch-popup absolute flex max-h-[76vh] w-[380px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-lg border bg-popover shadow-lg ring-1 ring-foreground/10"
      :style="panelStyle"
      role="dialog"
      aria-modal="true"
      :aria-label="t('branches.title')"
    >
      <GlassMaterial kind="dialog" />
      <div class="flex items-center gap-2 border-b px-3 py-2">
        <label
          class="branch-search flex min-w-0 flex-1 items-center gap-2 rounded-md border border-input bg-background/40 px-2.5 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/30"
        >
          <Search class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            ref="searchInput"
            v-model="branches.search"
            class="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            :placeholder="t('branches.searchWithActions')"
            :aria-label="t('branches.searchWithActions')"
            @keydown="onSearchKeydown"
          />
        </label>
        <Button
          variant="ghost"
          size="icon"
          :title="fetchLabel"
          :aria-label="fetchLabel"
          :aria-busy="branches.fetching"
          :disabled="branches.fetching"
          :class="{ 'motion-reduce:w-auto motion-reduce:px-2': branches.fetching }"
          @click="onFetch"
        >
          <RefreshCw aria-hidden="true" class="h-3.5 w-3.5" :class="{ 'motion-safe:animate-spin': branches.fetching }" />
          <span v-if="branches.fetching" class="hidden text-xs motion-reduce:inline">{{ fetchLabel }}</span>
        </Button>
        <Button
          variant="ghost"
          size="icon"
          :title="t('toolbar.settings')"
          :aria-label="t('toolbar.settings')"
          @click="runPopupAction('Settings')"
        >
          <Settings2 class="h-3.5 w-3.5" />
        </Button>
      </div>

      <div v-if="actionGroups.some((group) => group.length)" class="max-h-[32vh] shrink-0 overflow-auto px-1.5 py-1">
        <template v-for="(group, index) in actionGroups" :key="index">
          <div v-if="group.length" class="border-b py-1">
            <button
              v-for="action in group"
              :key="action.label"
              type="button"
              class="flex h-6 w-full items-center gap-2 rounded px-2 text-left text-xs not-disabled:hover:bg-accent focus-visible:bg-accent disabled:opacity-50"
              :disabled="action.disabled"
              @click="action.run"
            >
              <component :is="action.icon" aria-hidden="true" class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span class="truncate">{{ action.label }}</span>
            </button>
          </div>
        </template>
      </div>

      <VirtualList
        ref="list"
        :items="rows"
        :item-height="28"
        :get-key="rowKey"
        :preserve-scroll-anchor="true"
        recycle-keys
        class="branch-list min-h-0 min-w-0 text-sm"
        @keydown="onListKeydown"
        @focusin="onFocusIn"
        :style="{ height: `${Math.min(rows.length * 28, 480)}px` }"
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
            :data-branch-key="row.key"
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
              :title="row.entry.upstream ? `${row.entry.name} → ${row.entry.upstream}` : row.entry.name"
              :aria-current="row.entry.isHead ? 'true' : undefined"
              aria-haspopup="menu"
              data-branch-target
              @click="$event.detail < 2 && openRowActions(row.entry, $event)"
              @keydown.right="openRowActions(row.entry, $event)"
            >
              <RefGlyph :kind="row.entry.kind === 'tag' ? 'tag' : 'branch'" />
              <span class="min-w-0 truncate text-xs">{{ row.label }}</span>
              <span
                v-if="row.entry.isHead && row.section === 'local'"
                class="shrink-0 rounded bg-accent px-1 text-[10px]"
              >{{ t('branches.current') }}</span>
              <BranchSync v-if="row.section === 'local'" :behind="row.entry.behind ?? 0" :ahead="row.entry.ahead ?? 0" :unfetched="row.entry.isHead && branches.hasUnfetched" />
              <span v-if="row.entry.upstream" class="ml-auto max-w-[36%] truncate text-xs text-muted-foreground">{{ row.entry.upstream }}</span>
            </button>
            <button
              type="button"
              class="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              aria-haspopup="menu"
              :aria-label="t('branches.refActions', { name: row.entry.name })"
              @click.stop="$event.detail < 2 && openRowActions(row.entry, $event)"
              @keydown.right="openRowActions(row.entry, $event)"
            >
              <ChevronRight aria-hidden="true" class="size-3" />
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
            ref="menuFirstItem"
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
        {{ workspace.repoPath ?? t("branches.noRepository") }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.branch-popup {
  left: clamp(8px, var(--branch-anchor-x, calc(50vw - 190px)), calc(100vw - min(380px, 100vw - 16px) - 8px));
  top: min(var(--branch-anchor-y, 12vh), 20vh);
}
</style>
