<script setup lang="ts">
import BranchSync from "@/features/branches/BranchSync.vue";
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { ChevronDown, ChevronRight, Folder, Search } from "@lucide/vue";
import RefGlyph from "@/components/common/RefGlyph.vue";
import { useBranchesStore } from "@/stores/branchesStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useChangesStore } from "@/stores/changesStore";
import { useLogStore } from "@/stores/logStore";
import { useRewriteStore } from "@/stores/rewriteStore";
import { useSyncStore } from "@/stores/syncStore";
import { openDialog } from "@/composables/useDialog";
import { toast } from "@/composables/useToast";
import ConfirmDialog from "@/components/common/ConfirmDialog.vue";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import NewBranchDialog from "./NewBranchDialog.vue";
import RenameBranchDialog from "./RenameBranchDialog.vue";
import CompareBranchesDialog from "./CompareBranchesDialog.vue";
import VirtualList from "@/components/common/VirtualList.vue";
import { logBranchListRows, type LogBranchListRow } from "./logBranchListRows";
import { currentRevision } from "./refTargets";
import { notifyBranchDeleted } from "./branchRestoreToast";
import type { RefEntry } from "@/lib/backend";
import { formatErrorMessage } from "@/lib/errors";
import { writeClipboardText } from "@/lib/clipboard";
import { markContextHandled } from "@/lib/contextMenu";
import { runAction } from "@/actions";
import { ownsWorkspaceInitialReads } from "@/composables/workspaceOpenState";
import { useRepositoryAction } from "@/composables/useRepositoryAction";
import { useBranchListKeyboard, type BranchListHandle } from "./useBranchListKeyboard";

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
});

const groupByDir = computed(() => settings.settings?.git?.groupBranchesByDirectory ?? true);
const showTags = computed(() => settings.settings?.git?.showTags ?? true);
const searchActive = computed(() => !!branches.search?.trim());
const collapseStorageKey = computed(
  () => `gitx.logBranches.collapsed:${workspace.repoPath ?? ""}`,
);
function readCollapsedGroups() {
  try {
    const stored = JSON.parse(localStorage.getItem(collapseStorageKey.value) ?? "[]");
    return new Set<string>(Array.isArray(stored) ? stored.filter((key): key is string => typeof key === "string") : []);
  } catch {
    return new Set<string>();
  }
}
const collapsedGroups = ref(readCollapsedGroups());
const searchCollapsedGroups = ref(new Set<string>());
const visibleCollapsedGroups = computed(() =>
  searchActive.value ? searchCollapsedGroups.value : collapsedGroups.value,
);

const rows = computed(() =>
  logBranchListRows(
    branches.filteredLocal,
    branches.filteredRemote,
    branches.filteredTags,
    groupByDir.value,
    showTags.value,
    visibleCollapsedGroups.value,
    searchActive.value,
  ),
);
const rowKey = (row: LogBranchListRow) => row.key;
const list = ref<BranchListHandle | null>(null);
const searchInput = ref<HTMLInputElement | null>(null);
const { onFocusIn, onListKeydown, onSearchKeydown } = useBranchListKeyboard(
  rows, list, searchInput, captureAction, (entry, point) => {
    menuPos.value = point;
    menuFor.value = entry;
  },
);
watch(
  () => branches.search,
  (value, previous) => {
    if (value !== previous) searchCollapsedGroups.value = new Set();
    list.value?.scrollToIndex(0);
  },
  { flush: "post" },
);
watch(
  () => workspace.repoPath,
  () => {
    collapsedGroups.value = readCollapsedGroups();
    searchCollapsedGroups.value = new Set();
  },
);

function toggleBranchGroup(key: string) {
  const target = searchActive.value ? searchCollapsedGroups : collapsedGroups;
  const next = new Set(target.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  target.value = next;
  if (!searchActive.value) {
    try {
      localStorage.setItem(collapseStorageKey.value, JSON.stringify([...next]));
    } catch {
      // The branch tree remains usable when browser storage is disabled.
    }
  }
}

onMounted(() => {
  if (!ownsWorkspaceInitialReads(workspace)) void branches.refresh();
});

function openRefMenu(entry: RefEntry | null, e: MouseEvent) {
  if (!entry) return;
  markContextHandled(e);
  menuPos.value = { x: e.clientX, y: e.clientY };
  menuFor.value = entry;
}

function closeMenu() {
  menuFor.value = null;
}

async function afterBranchChange(source: ReturnType<typeof captureAction>) {
  if (!source.current()) return;
  await changes.refresh();
  if (!source.current()) return;
  await log.load(true);
  if (!source.current()) return;
  await branches.refresh();
}

/** Single click: select + filter Log to this ref (IDEA-like). */
defineProps<{ navigation?: boolean }>();
const emit = defineEmits<{ filterHistory: [] }>();
async function onSelect(entry: RefEntry) {
  emit("filterHistory");
  branches.selectedFullName = entry.fullName;
  log.setRevisions([entry.fullName]);
  await log.applyFilters();
}

async function onSelectHead(entry: RefEntry | null) {
  emit("filterHistory");
  branches.selectedFullName = entry?.fullName ?? null;
  log.setRevisions(["HEAD"]);
  await log.applyFilters();
}

/** Double click: checkout. */
async function onCheckout(entry: RefEntry) {
  const source = captureAction();
  if (!source.current()) return;
  try {
    if ((await branches.checkout(entry)) === false) return;
    if (!source.current()) return;
    toast({ title: t("branches.checkedOut", { name: entry.name }) });
  } catch (e) {
    if (!source.current()) return;
    toast({ title: t("branches.checkoutFailed"), description: formatErrorMessage(e) });
  }
}

async function onNewBranchFrom(entry: RefEntry) {
  const source = captureAction();
  if (!source.current()) return;
  const start = entry.fullName;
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
    message: t(entry.kind === "remoteBranch" ? "branches.deleteRemoteHint" : "branches.deleteHint"),
    confirmLabel: t("branches.delete"),
    destructive: true,
  });
  if (!ok || !source.current()) return;
  try {
    if (entry.kind === "remoteBranch") {
      const parts = entry.name.split("/");
      const remote = parts[0] ?? "origin";
      const branch = parts.slice(1).join("/") || entry.name;
      await getRemoteDelete(source, remote, branch);
    } else {
      const sha = await branches.deleteBranch(entry.name, true);
      if (!source.current()) return;
      notifyBranchDeleted(entry.name, sha);
    }
    await afterBranchChange(source);
  } catch (e) {
    if (!source.current()) return;
    toast({ title: t("branches.deleteFailed"), description: formatErrorMessage(e) });
  }
}

async function getRemoteDelete(
  source: ReturnType<typeof captureAction>,
  remote: string,
  branch: string,
) {
  const { getBackend } = await import("@/lib/backend");
  if (!source.current()) return;
  await getBackend().remoteDeleteBranch({
    path: source.path!,
    remote,
    branch,
  });
  if (!source.current()) return;
  toast({ title: t("branches.deleted", { name: `${remote}/${branch}` }) });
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

async function onMergeIntoCurrent(entry: RefEntry) {
  const source = captureAction();
  if (!source.current()) return;
  await rewrite.merge({ branches: [entry.fullName] });
  await afterBranchChange(source);
}

async function onRebaseCurrentOnto(entry: RefEntry) {
  const source = captureAction();
  if (!source.current()) return;
  await rewrite.rebase({ upstream: entry.fullName });
  await afterBranchChange(source);
}

async function onCheckoutAndRebase(entry: RefEntry) {
  const source = captureAction();
  if (!source.current()) return;
  const current = branches.refs?.current;
  if (!current) return;
  await rewrite.rebase({ upstream: currentRevision(branches.refs), branch: entry.name });
  await afterBranchChange(source);
}

async function onPullUsing(entry: RefEntry, rebase: boolean) {
  const source = captureAction();
  if (!source.current()) return;
  const parts = entry.name.split("/");
  const remote = parts[0] ?? "origin";
  const branch = parts.slice(1).join("/") || entry.name;
  await sync.pull({ remote, branch, rebase });
  await afterBranchChange(source);
}

async function onPush(entry: RefEntry) {
  await runAction("Git.Push", {
    repoIds: workspace.toplevel ? [workspace.toplevel] : [],
    selection: { refs: [entry.fullName] },
    source: "popup",
    place: "BranchesPane",
    folderPath: workspace.folderPath,
  });
}

function rowClass(entry: RefEntry | null | undefined, head = false) {
  const active = head
    ? log.filters.revisions?.includes("HEAD")
    : entry && log.filters.revisions?.includes(entry.fullName);
  return ["hover:bg-accent", active ? "bg-selection/40" : "", entry?.isHead ? "font-medium" : ""];
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col border-r bg-background text-[12.5px]">
    <div class="flex items-center gap-1.5 border-b px-2 py-1.5">
      <Search class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <input
        ref="searchInput"
        v-model="branches.search"
        class="h-6 min-w-0 flex-1 bg-transparent text-[12px] outline-none"
        :placeholder="t('branches.search')"
        :aria-label="t('branches.search')"
        @keydown="onSearchKeydown"
      />
    </div>

    <VirtualList
      ref="list"
      :items="rows"
      :item-height="28"
      :get-key="rowKey"
      :preserve-scroll-anchor="true"
      recycle-keys
      class="branch-list min-w-0"
      @keydown="onListKeydown"
      @focusin="onFocusIn"
    >
      <template #default="{ item: row }">
        <div
          v-if="row.kind === 'head'"
          :data-branch-key="row.key"
          class="mx-1 flex h-full min-w-0 items-center gap-1.5 rounded pr-2 text-left hover:bg-accent"
          :class="rowClass(row.entry, true)"
          @contextmenu="openRefMenu(row.entry, $event)"
        >
          <button
            type="button"
            class="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            :aria-label="t('branches.head')"
            data-branch-target
            @click="onSelectHead(row.entry)"
          >
            <RefGlyph kind="branch" />
            <span class="min-w-0 flex-1 truncate">{{ t("branches.head") }}</span>
            <RefGlyph v-if="row.entry?.isHead" kind="check" />
          </button>
        </div>
        <button
          v-else-if="row.kind === 'group' || row.kind === 'remoteGroup' || row.kind === 'folder'"
          type="button"
          class="mx-1 flex h-full min-w-0 items-center gap-1.5 rounded pr-2 text-left text-muted-foreground hover:bg-accent hover:text-foreground"
          :style="{ paddingLeft: `${row.kind === 'group' ? 6 : 12 + Math.min(row.kind === 'folder' ? row.depth : 0, 6) * 12}px` }"
          :title="row.kind === 'folder' ? row.title : undefined"
          :aria-expanded="row.expanded"
          :data-branch-group="row.key"
          @click="toggleBranchGroup(row.key)"
        >
          <ChevronDown v-if="row.expanded" aria-hidden="true" class="h-3.5 w-3.5 shrink-0" />
          <ChevronRight v-else aria-hidden="true" class="h-3.5 w-3.5 shrink-0" />
          <Folder aria-hidden="true" class="h-3.5 w-3.5 shrink-0" />
          <span class="min-w-0 truncate text-[11px] font-medium">
            {{ row.kind === "group" ? t(`branches.${row.section}`) : row.label }}
          </span>
          <span v-if="navigation && row.kind !== 'folder'" class="ml-auto text-[11px] tabular-nums">{{ row.count }}</span>
        </button>
        <div
          v-else-if="row.kind === 'ref'"
          :data-branch-key="row.key"
          class="mx-1 flex h-full min-w-0 items-center gap-1.5 rounded pr-2 text-left hover:bg-accent"
          :style="{ paddingLeft: `${8 + Math.min(row.depth, 6) * 12}px` }"
          :class="rowClass(row.entry)"
          :data-current-ref="navigation && row.entry.isHead || undefined"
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
            data-branch-target
            @click="$event.detail < 2 && onSelect(row.entry)"
            @dblclick="onCheckout(row.entry)"
          >
            <RefGlyph :kind="row.entry.kind === 'tag' ? 'tag' : 'branch'" />
            <span class="min-w-0 flex-1 truncate">{{ row.label }}</span>
            <RefGlyph v-if="row.entry.isHead" kind="check" />
            <BranchSync v-if="row.section === 'local'" :behind="row.entry.behind ?? 0" :ahead="row.entry.ahead ?? 0" :unfetched="row.entry.isHead && branches.hasUnfetched" />
          </button>
        </div>
        <button
          v-else-if="row.kind === 'emptyRemote'"
          type="button"
          class="h-full px-3 text-left text-[11px] text-muted-foreground hover:text-foreground"
          @click="
            runAction('Git.Configure.Remotes', {
              repoIds: workspace.toplevel ? [workspace.toplevel] : [],
              selection: {},
              source: 'popup',
              place: 'BranchesPane',
              folderPath: workspace.folderPath,
            })
          "
        >
          {{ t("branches.noRemotes") }}
        </button>
      </template>
    </VirtualList>

    <ContextMenuSurface
      :open="!!menuFor"
      :anchor-x="menuPos.x"
      :anchor-y="menuPos.y"
      :width="280"
      :estimated-height="380"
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
            onPush(menuFor);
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
          v-if="
            (menuFor.kind === 'localBranch' && !menuFor.isHead) || menuFor.kind === 'remoteBranch'
          "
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
  </div>
</template>
