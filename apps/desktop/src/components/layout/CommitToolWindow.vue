<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from "vue";
import { Pane, Splitpanes } from "splitpanes";
import { useI18n } from "vue-i18n";
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Plus,
  Minus,
  RefreshCw,
  ListPlus,
  LoaderCircle,
} from "@lucide/vue";
import EmptyState from "@/components/common/EmptyState.vue";
import ErrorState from "@/components/common/ErrorState.vue";
import Skeleton from "@/components/common/Skeleton.vue";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import ChangesTree from "@/features/commit/ChangesTree.vue";
import CommitMessageEditor from "@/features/commit/CommitMessageEditor.vue";
import CommitChangeSummary from "@/features/commit/CommitChangeSummary.vue";
import RepoStateBanner from "@/features/merge/RepoStateBanner.vue";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useChangesStore, type ChangesSection } from "@/stores/changesStore";
import FileListModeButton from "@/components/files/FileListModeButton.vue";
import { openChangeDiff } from "@/features/commit/openChangeDiff";
import { focusCommitUi } from "@/features/commit/focusCommitUi";
import { useLayoutStore } from "@/stores/layoutStore";
import { useRewriteStore } from "@/stores/rewriteStore";
import { useStashShelfStore } from "@/stores/stashShelfStore";
import { useFileViewerStore } from "@/stores/fileViewerStore";
import { useFileTreeStore } from "@/stores/fileTreeStore";
import { beginWorktreeRestore } from "@/stores/worktreeRestoreEditors";
import { useHistoryStore } from "@/stores/historyStore";
import { toast } from "@/composables/useToast";
import { describeGitPaths } from "@/features/commit/gitOperationNotices";
import { confirmDialog, promptDialog } from "@/composables/useConfirm";
import { getBackend } from "@/lib/backend";
import { runAction } from "@/actions";
import { useRepositoryAction } from "@/composables/useRepositoryAction";
import { useWorkspaceOpen } from "@/composables/useWorkspaceOpen";
import { ownsWorkspaceInitialReads } from "@/composables/workspaceOpenState";
import { openDialog } from "@/composables/useDialog";
import StopTrackingDialog from "@/features/commit/StopTrackingDialog.vue";
import RollbackChangesDialog from "@/features/commit/RollbackChangesDialog.vue";
import CommitFilesDialog from "@/features/commit/CommitFilesDialog.vue";
import MoveToChangelistDialog from "@/features/commit/MoveToChangelistDialog.vue";
import { formatErrorMessage } from "@/lib/errors";
import { commands } from "@/lib/backend/bindings";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { isTauri } from "@/lib/utils";
import { writeClipboardText } from "@/lib/clipboard";
import { changeLocation } from "@/features/commit/changeLocation";
import { requestTerminalDirectory } from "@/features/terminal/terminalDirectoryRequest";
import { addToVcsPaths } from "@/features/commit/addToVcsPaths";

const { t } = useI18n();
const workspace = useWorkspaceStore();
const changes = useChangesStore();
const layout = useLayoutStore();
const rewrite = useRewriteStore();
const stashShelf = useStashShelfStore();
const files = useFileViewerStore();
const history = useHistoryStore();
const { pending: openingWorkspace, enableVcs } = useWorkspaceOpen();

const ctxMenu = ref<{
  open: boolean;
  x: number;
  y: number;
  path: string | null;
  section: ChangesSection;
  header: boolean;
  directory: boolean;
  target: ChangesTarget;
  addPaths: string[];
} | null>(null);

const captureRepository = useRepositoryAction(closeCtx);
watch(() => [changes.selectedSection, changes.stagingMode, ...changes.selectedPaths], closeCtx, {
  flush: "sync",
});
watch(
  () => [...changes.checkedPaths],
  () => {
    if (ctxMenu.value?.section === "unversioned") closeCtx();
  },
  { flush: "sync" },
);
watch(
  () => changes.snapshot,
  () => {
    const menu = ctxMenu.value;
    if (!menu?.open || !changes.snapshot) return;
    const available =
      menu.section === "ignored"
        ? changes.ignored.map((file) => file.path)
        : changes.pathsForSection(menu.section);
    if (menu.directory) {
      if (!available.some((path) => path === menu.path || path.startsWith(`${menu.path}/`)))
        closeCtx();
    } else if ([...menu.target.paths, ...menu.addPaths].some((path) => !available.includes(path)))
      closeCtx();
  },
);

const changeTree = ref<InstanceType<typeof ChangesTree> | null>(null);
const showMessageEditor = computed(() => !layout.commitControlsHidden);
const toolbarChangeFiles = computed(() =>
  (changes.snapshot?.files ?? []).filter(
    (file) => file.kind !== "ignored" && file.indexStatus !== "!",
  ),
);
const commitMessageSize = ref(37);
function resizeCommitPanel(payload: { event?: Event; panes: { size: number }[] }) {
  if (payload.event && showMessageEditor.value && payload.panes[1])
    commitMessageSize.value = Math.max(22, Math.min(67, payload.panes[1].size));
}

const ctxIsStaged = computed(() => ctxMenu.value?.section === "staged");
const ctxIsUnversioned = computed(() => ctxMenu.value?.section === "unversioned");
function onlyDeletedAdditions(paths: string[]) {
  const files = changes.snapshot?.files ?? [];
  return (
    paths.length > 0 &&
    paths.every((path) =>
      files.some(
        (file) =>
          file.path === path &&
          file.indexStatus === "A" &&
          file.worktreeStatus === "D" &&
          !file.origPath,
      ),
    )
  );
}
const ctxCanUnstage = computed(() =>
  changes.stagingMode
    ? ctxIsStaged.value
    : !!ctxMenu.value && !ctxMenu.value.header && onlyDeletedAdditions(ctxMenu.value.target.paths),
);
const ctxIsTrackedChange = computed(
  () =>
    !!ctxMenu.value &&
    !ctxMenu.value.header &&
    !ctxMenu.value.directory &&
    ctxMenu.value.section !== "unversioned" &&
    ctxMenu.value.section !== "ignored",
);
const ctxChangelistId = computed(() => {
  const section = ctxMenu.value?.section;
  return section?.startsWith("changelist:") ? section.slice("changelist:".length) : null;
});
const ctxCanDeleteChangelist = computed(
  () =>
    !!ctxMenu.value &&
    !ctxMenu.value.directory &&
    !changes.stagingMode &&
    !!ctxChangelistId.value &&
    ctxChangelistId.value !== "default",
);
const ctxShowMoveChangelist = computed(
  () =>
    !!ctxMenu.value &&
    !ctxMenu.value.directory &&
    !changes.stagingMode &&
    !ctxIsUnversioned.value &&
    ctxMenu.value.section !== "ignored" &&
    (!ctxMenu.value.header || ctxMenu.value.target.paths.length > 0),
);

const refreshStatusLabel = computed(() =>
  t(changes.loading ? "actions.refreshingStatus" : "actions.refreshStatus"),
);
function refreshStatus() {
  if (workspace.isRepo && !changes.loading) return changes.refresh();
}

onMounted(() => {
  if (workspace.isRepo) {
    if (!ownsWorkspaceInitialReads(workspace)) void changes.refresh();
    void rewrite.refreshOpState();
  }
});

watch(
  () => workspace.repoPath,
  () => {
    if (workspace.isRepo) {
      if (!ownsWorkspaceInitialReads(workspace)) void changes.refresh();
      void rewrite.refreshOpState();
    }
  },
);

function openDiff(path: string, section: ChangesSection) {
  void openChangeDiff(path, section);
}

function openFile(path: string) {
  void files.open(path);
}

function captureSelection(paths = changes.selectedPaths, section = changes.selectedSection) {
  return {
    ...captureRepository(),
    paths: [...paths],
    section,
    stagingMode: changes.stagingMode,
  };
}
type ChangesTarget = ReturnType<typeof captureSelection>;

async function addSelected(target: ChangesTarget) {
  if (!target.current() || !target.paths.length) return;
  // Changelist metadata can remove an unversioned target without replacing status.
  // Reject the frozen range instead of silently changing the menu's file count.
  const available = new Set(changes.unversioned.map((file) => file.path));
  if (target.paths.some((path) => !available.has(path))) return;
  await changes.add(target.paths);
  if (target.current())
    toast({ title: t("actions.addToVcs"), description: describeGitPaths(target.paths) });
}

async function stageSelected(target = captureSelection()) {
  if (!target.current() || !target.paths.length) return;
  if (target.section === "unversioned") await changes.add(target.paths);
  else await changes.stage(target.paths);
  if (target.current())
    toast({ title: t("actions.stage"), description: describeGitPaths(target.paths) });
}

async function unstageSelected(target = captureSelection()) {
  if (!target.current() || !target.paths.length) return;
  if (!target.stagingMode && !onlyDeletedAdditions(target.paths)) return;
  await changes.unstage(target.paths);
  if (target.current())
    toast({ title: t("actions.unstage"), description: describeGitPaths(target.paths) });
}

const indexActions = ["stage", "unstage"] as const;
type SelectionIndexAction = (typeof indexActions)[number];
type IndexAction = SelectionIndexAction | "stageAll";
const pendingIndexAction = shallowRef<{ action: IndexAction; current: () => boolean } | null>(null);
const busyIndexAction = computed(() =>
  pendingIndexAction.value?.current() ? pendingIndexAction.value.action : null,
);
const selectionIndexAction = computed<SelectionIndexAction | null>(() => {
  const section = changes.selectedSection;
  if (!workspace.isRepo || !changes.stagingMode || !changes.selectedPaths.length) return null;
  if (section !== "staged" && section !== "unstaged" && section !== "unversioned") return null;
  const available = new Set(changes.pathsForSection(section));
  if (!changes.selectedPaths.every((path) => available.has(path))) return null;
  return section === "staged" ? "unstage" : "stage";
});

const canStageAll = computed(
  () =>
    workspace.isRepo &&
    changes.stagingMode &&
    (changes.unstaged.length > 0 || changes.unversioned.length > 0),
);

async function runToolbarIndexAction(action: IndexAction) {
  if (busyIndexAction.value) return;
  if (action === "stageAll" ? !canStageAll.value : selectionIndexAction.value !== action) return;
  const target =
    action === "stageAll"
      ? captureSelection([...changes.unstaged, ...changes.unversioned].map((file) => file.path))
      : captureSelection();
  if (!target.current()) return;
  const pending = { action, current: target.current };
  pendingIndexAction.value = pending;
  try {
    if (action === "stage") await stageSelected(target);
    else if (action === "unstage") await unstageSelected(target);
    else {
      await changes.stage(target.paths);
      if (target.current()) toast({ title: t("commitTw.stageAll") });
    }
  } catch (error) {
    if (target.current()) toast({ title: formatErrorMessage(error) });
  } finally {
    if (pendingIndexAction.value === pending) pendingIndexAction.value = null;
  }
}

async function newChangelist(target = captureSelection()) {
  if (!target.current()) return;
  const name = await promptDialog({
    title: t("changelist.new"),
    placeholder: t("changelist.namePlaceholder"),
    allowEmpty: false,
  });
  if (!name?.trim() || !target.current()) return;
  const created = await changes.createChangelist(name.trim(), true);
  if (created && target.current()) toast({ title: t("changelist.new"), description: name.trim() });
}

async function ignoreSelected(target: ChangesTarget) {
  if (!target.current() || !target.paths.length) return;
  await changes.ignore(target.paths);
  if (target.current())
    toast({ title: t("commitTw.ignored"), description: describeGitPaths(target.paths) });
}

async function stopTrackingSelected(target: ChangesTarget) {
  if (!target.current() || !target.paths.length) return;
  const choice = await openDialog<{ addToGitignore: boolean } | null>(StopTrackingDialog, {
    count: target.paths.length,
  });
  if (!choice || !target.current()) return;
  await changes.rmCached(target.paths, choice.addToGitignore);
  if (target.current())
    toast({ title: t("commitTw.untracked"), description: describeGitPaths(target.paths) });
}

async function stashSelected(target: ChangesTarget) {
  if (!target.current() || !target.paths.length) return;
  const ok = await stashShelf.promptStash({
    paths: target.paths,
    includeUntracked: target.section === "unversioned",
  });
  if (!ok || !target.current()) return;
  layout.bottomOpen = true;
  layout.activeBottomTab = stashShelf.combineTab ? "stashesShelves" : "stash";
}

async function shelveSelected(target: ChangesTarget) {
  if (!target.current()) return;
  if (!(await stashShelf.promptShelf(target.paths)) || !target.current()) return;
  layout.bottomOpen = true;
  layout.activeBottomTab = stashShelf.combineTab ? "stashesShelves" : "shelf";
}

async function rollbackSelected(target: ChangesTarget) {
  if (!target.current() || !target.path || !target.repoId || !target.paths.length) return;
  const choice = await openDialog<{ paths: string[] } | null>(RollbackChangesDialog, {
    initialPaths: [...target.paths],
  });
  if (!choice?.paths.length || !target.current()) return;
  const paths = [...new Set(choice.paths)];
  const candidates = [...changes.staged, ...changes.unstaged, ...changes.unversioned];
  const newPaths = new Set(
    candidates
      .filter(
        (file) =>
          paths.includes(file.path) &&
          !file.origPath &&
          (file.kind === "untracked" || file.indexStatus === "A" || file.worktreeStatus === "A"),
      )
      .map((file) => file.path),
  );
  if (newPaths.size) {
    const confirmed = await confirmDialog({
      title: t("commitTw.rollbackTitle"),
      message: t("commitTw.rollbackNewFilesConfirm", { count: newPaths.size }),
      confirmLabel: t("commitTw.rollbackContinue"),
      destructive: true,
    });
    if (!confirmed || !target.current()) return;
  }
  const editors = beginWorktreeRestore(target.path, paths);
  try {
    // Freeze the section as well as paths: confirmation may outlive selection.
    if (target.stagingMode && target.section === "staged") {
      const stagedSet = new Set(changes.staged.map((file) => file.path));
      const stagedPaths = paths.filter((path) => stagedSet.has(path) && !newPaths.has(path));
      if (stagedPaths.length) await changes.unstage(stagedPaths);
    }
    for (const filePath of paths) {
      if (!target.current()) return;
      if (newPaths.has(filePath)) {
        await getBackend().rollbackNewFile({
          repoId: target.repoId,
          path: target.path,
          filePath,
        });
      } else {
        await getBackend().checkoutPathFromRev({
          repoId: target.repoId,
          path: target.path,
          rev: "HEAD",
          filePath,
        });
      }
      editors.restored(filePath);
    }
  } finally {
    editors.release();
    if (target.current()) {
      await Promise.allSettled([
        changes.refresh(),
        ...(newPaths.size ? [useFileTreeStore().refreshExpanded()] : []),
      ]);
    }
  }
  if (!target.current()) return;
  toast({ title: t("commitTw.rollbackDone"), description: describeGitPaths(paths) });
}

async function moveToChangelistSelected(target: ChangesTarget) {
  if (!target.current() || !target.section) return;
  const sourceListId = target.section.startsWith("changelist:")
    ? target.section.slice("changelist:".length)
    : null;
  const choice = await openDialog<{
    paths: string[];
    targetListId: string | null;
    newName: string | null;
  } | null>(MoveToChangelistDialog, {
    initialPaths: [...target.paths],
    sourceListId,
  });
  if (!choice?.paths.length || !target.current()) return;
  let listId = choice.targetListId;
  let description = changes.changelists?.lists.find((list) => list.id === listId)?.name ?? "";
  if (choice.newName?.trim()) {
    const nameToUse = choice.newName.trim();
    const created = await changes.createChangelist(nameToUse, false);
    if (!created || !target.current()) return;
    listId = created.lists.find((list) => list.name === nameToUse)?.id ?? null;
    description = nameToUse;
  }
  if (!listId) return;
  const moved = await changes.moveToChangelist(choice.paths, listId);
  if (moved && target.current()) {
    toast({
      title: t("commitTw.moveToChangelist"),
      description: description || listId,
    });
  }
}

async function deleteChangelistSelected(target: ChangesTarget) {
  if (!target.current() || changes.stagingMode || !target.section) return;
  const listId = target.section.startsWith("changelist:")
    ? target.section.slice("changelist:".length)
    : null;
  if (!listId || listId === "default") return;
  const list = changes.changelists?.lists.find((item) => item.id === listId);
  if (!list) return;
  const ok = await confirmDialog({
    title: t("changelist.deleteTitle"),
    message: t("changelist.deleteConfirm", { name: list.name }),
    confirmLabel: t("changelist.delete"),
    destructive: true,
  });
  if (!ok || !target.current()) return;
  const deleted = await changes.deleteChangelist(listId, "default");
  if (deleted && target.current()) {
    toast({ title: t("changelist.deleted"), description: list.name });
  }
}

async function copyPath(target: ChangesTarget, relative: boolean) {
  const path = target.paths[0];
  if (!target.current() || !path) return;
  const text =
    relative || !target.path
      ? path
      : `${target.path.replace(/[\\/]+$/, "")}/${path}`.replace(/\\/g, "/");
  await writeClipboardText(text);
  if (target.current()) toast({ title: t("commitTw.copiedPath"), description: text });
}

async function createPatchSelected(target: ChangesTarget) {
  if (!target.current()) return;
  await runAction("Create Patch", {
    repoIds: target.repoId ? [target.repoId] : [],
    selection: { files: target.paths },
    source: "context",
    place: "Git.ContextMenu.Changes",
    folderPath: workspace.folderPath,
  });
}

/** Multi-file commits own their message and selection in the shared file-picker dialog. */
async function commitFilesSelected(target: ChangesTarget) {
  if (!target.current() || !target.paths.length || !target.section) return;
  if (target.paths.length > 1) {
    await openDialog(CommitFilesDialog, {
      initialPaths: [...target.paths],
      section: target.section,
    });
    return;
  }
  if (target.stagingMode) {
    if (target.section === "unversioned") await changes.add(target.paths);
    else if (target.section !== "staged" && target.section !== "ignored") {
      await changes.stage(target.paths);
    }
  } else if (target.section !== "ignored") {
    changes.setChecked([...target.paths], target.section);
  }
  if (!target.current()) return;
  await focusCommitUi();
}

function onContext(payload: {
  path: string | null;
  section: ChangesSection;
  x: number;
  y: number;
  header?: boolean;
  directory?: boolean;
}) {
  if (payload.directory && payload.path) {
    payload = { ...payload, path: payload.path.replace(/[\\/]+$/, "") };
  }
  layout.vcsPopupOpen = false;
  const header = !!payload.header || !payload.path;
  let paths: string[];
  if (header) {
    paths =
      changes.selectedSection === payload.section && changes.selectedPaths.length
        ? [...changes.selectedPaths]
        : changes.pathsForSection(payload.section);
  } else if (
    !payload.directory &&
    changes.selectedSection === payload.section &&
    payload.path &&
    changes.selectedPaths.includes(payload.path)
  ) {
    paths = [...changes.selectedPaths];
  } else {
    paths = payload.path ? [payload.path] : [];
  }
  const target = captureSelection(paths, payload.section);
  if (!target.current()) return;
  ctxMenu.value = {
    open: true,
    x: payload.x,
    y: payload.y,
    path: payload.path,
    section: payload.section,
    header,
    directory: !!payload.directory,
    target,
    addPaths:
      payload.section === "unversioned" && !header && !payload.directory && payload.path
        ? addToVcsPaths(changes, payload.path)
        : [],
  };
}

function closeCtx() {
  if (ctxMenu.value) ctxMenu.value.open = false;
}

async function runCtx(action: string) {
  const menu = ctxMenu.value;
  if (!menu?.open) return;
  closeCtx();
  const target = menu.target;
  if (!target.current()) return;
  if (
    menu.directory &&
    !["openExplorer", "openTerminal", "copyPath", "copyRelative", "refresh"].includes(action)
  )
    return;
  const path = target.paths[0];
  try {
    switch (action) {
      case "openExplorer":
      case "openTerminal": {
        if (!menu.path || !target.path) break;
        if (!isTauri()) {
          toast({ title: t("terminal.desktopOnly") });
          break;
        }
        const location = changeLocation(target.path, menu.path, menu.directory);
        if (action === "openExplorer") {
          if (menu.directory) await commands.workspaceOpenDirectory(location.path);
          else await revealItemInDir(location.path);
        } else {
          requestTerminalDirectory(location.cwd, target.current);
          layout.bottomOpen = true;
          layout.activeBottomTab = "terminal";
        }
        break;
      }
      case "showDiff":
        if (path && target.section) await openChangeDiff(path, target.section);
        break;
      case "showHistory":
        if (path) await history.openFileHistory(path);
        break;
      case "openFile":
        if (path) await files.open(path);
        break;
      case "commit":
        await commitFilesSelected(target);
        break;
      case "rollback":
        await rollbackSelected(target);
        break;
      case "stage":
        await stageSelected(target);
        break;
      case "add":
        await addSelected({ ...target, paths: [...menu.addPaths] });
        break;
      case "unstage":
        await unstageSelected(target);
        break;
      case "moveChangelist":
        await moveToChangelistSelected(target);
        break;
      case "deleteChangelist":
        await deleteChangelistSelected(target);
        break;
      case "newChangelist":
        await newChangelist(target);
        break;
      case "ignore":
        await ignoreSelected(target);
        break;
      case "shelve":
        await shelveSelected(target);
        break;
      case "stash":
        await stashSelected(target);
        break;
      case "patch":
        await createPatchSelected(target);
        break;
      case "untrack":
        await stopTrackingSelected(target);
        break;
      case "copyPath":
        await copyPath(target, false);
        break;
      case "copyRelative":
        await copyPath(target, true);
        break;
      case "refresh":
        await refreshStatus();
        break;
    }
  } catch (error) {
    if (target.current()) toast({ title: formatErrorMessage(error) });
  }
}
</script>

<template>
  <div
    class="flex h-full min-h-0 flex-col bg-sidebar"
    data-gitx-context="changes"
    :class="{
      'ring-1 ring-primary/40': layout.commitTwMode === 'float',
      'border-l-2 border-l-primary': layout.commitTwMode === 'window',
    }"
  >
    <header class="flex h-8 shrink-0 items-center px-2.5 text-xs font-medium" data-commit-header>
      <span>{{ t("toolWindows.commit") }}</span>
    </header>
    <div
      class="flex min-h-8 shrink-0 flex-wrap items-center gap-0.5 px-1.5"
      role="toolbar"
      :aria-label="t('commitTw.changesTree')"
      data-commit-toolbar
    >
      <Tip :text="refreshStatusLabel">
        <Button
          variant="ghost"
          size="icon"
          :aria-label="refreshStatusLabel"
          :aria-busy="changes.loading"
          :aria-disabled="changes.loading || !workspace.isRepo"
          :disabled="!workspace.isRepo"
          @click="refreshStatus"
        >
          <RefreshCw
            aria-hidden="true"
            class="h-3.5 w-3.5"
            :class="{ 'animate-spin motion-reduce:animate-none': changes.loading }"
          />
        </Button>
      </Tip>
      <FileListModeButton preference="changesListMode" />
      <Tip v-if="changeTree" :text="t('commitTw.expandAll')">
        <Button
          variant="ghost"
          size="icon"
          :aria-label="t('commitTw.expandAll')"
          @click="changeTree?.expandAll()"
        >
          <ChevronsUpDown aria-hidden="true" class="h-3.5 w-3.5" />
        </Button>
      </Tip>
      <Tip v-if="changeTree" :text="t('commitTw.collapseAll')">
        <Button
          variant="ghost"
          size="icon"
          :aria-label="t('commitTw.collapseAll')"
          @click="changeTree?.collapseAll()"
        >
          <ChevronsDownUp aria-hidden="true" class="h-3.5 w-3.5" />
        </Button>
      </Tip>
      <!-- Show Diff removed (GIT-38): left-click already opens Diff. -->
      <template v-if="changes.stagingMode">
        <Tip v-for="action in indexActions" :key="action" :text="t(`actions.${action}`)">
          <Button
            variant="ghost"
            size="icon"
            :aria-label="t(`actions.${action}`)"
            :aria-busy="busyIndexAction === action"
            :aria-disabled="!!busyIndexAction || selectionIndexAction !== action"
            :disabled="selectionIndexAction !== action && busyIndexAction !== action"
            @click="runToolbarIndexAction(action)"
          >
            <LoaderCircle
              v-if="busyIndexAction === action"
              aria-hidden="true"
              class="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
            />
            <Plus v-else-if="action === 'stage'" aria-hidden="true" class="h-3.5 w-3.5" />
            <Minus v-else aria-hidden="true" class="h-3.5 w-3.5" />
          </Button>
        </Tip>
        <Tip :text="t('commitTw.stageAll')">
          <Button
            variant="ghost"
            size="xs"
            :disabled="!canStageAll && busyIndexAction !== 'stageAll'"
            :aria-disabled="!!busyIndexAction || !canStageAll"
            :aria-busy="busyIndexAction === 'stageAll'"
            @click="runToolbarIndexAction('stageAll')"
          >
            <LoaderCircle
              v-if="busyIndexAction === 'stageAll'"
              aria-hidden="true"
              class="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
            />
            {{ t("commitTw.stageAll") }}
          </Button>
        </Tip>
      </template>
      <template v-else>
        <!-- Visible label → no tip with the same string (GIT-37). -->
        <Button variant="ghost" size="xs" class="gap-1" @click="newChangelist()">
          <ListPlus class="h-3.5 w-3.5" />
          {{ t("changelist.new") }}
        </Button>
      </template>
      <CommitChangeSummary class="commit-summary-host ml-auto pr-1" :files="toolbarChangeFiles" />
    </div>

    <EmptyState
      v-if="!workspace.folderPath"
      :title="t('empty.noFolderTitle')"
      :description="t('empty.noFolderHint')"
    />
    <EmptyState
      v-else-if="!workspace.isRepo"
      :title="t('empty.notVcs')"
      :description="t('empty.notVcsHint')"
    >
      <Button
        size="sm"
        class="gap-2"
        :disabled="openingWorkspace"
        :aria-busy="openingWorkspace"
        :aria-label="t('empty.enableVcs')"
        @click="enableVcs"
      >
        <LoaderCircle
          v-if="openingWorkspace"
          class="h-4 w-4 animate-spin motion-reduce:animate-none"
        />
        <span v-if="openingWorkspace" role="status">{{ t("common.loading") }}</span>
        <span v-else>{{ t("empty.enableVcs") }}</span>
      </Button>
    </EmptyState>
    <ErrorState v-else-if="changes.error" :message="t('empty.statusFailed')" :title="changes.error">
      <Button size="sm" variant="outline" @click="refreshStatus">{{ t("empty.retry") }}</Button>
    </ErrorState>
    <template v-else>
      <RepoStateBanner />
      <Splitpanes
        horizontal
        class="commit-panes min-h-0 flex-1"
        :class="{ 'without-message': !showMessageEditor }"
        :maximize-panes="false"
        @resized="resizeCommitPanel"
      >
        <Pane :size="showMessageEditor ? 100 - commitMessageSize : 100" :min-size="33">
          <div class="flex h-full min-h-0 flex-col bg-sidebar">
            <div v-if="changes.loading && !changes.snapshot" class="space-y-2 p-2">
              <Skeleton class="h-4 w-2/3" />
              <Skeleton class="h-4 w-1/2" />
              <Skeleton class="h-4 w-3/4" />
            </div>
            <template v-else>
              <div
                v-if="changes.changelists?.warnings?.length"
                role="status"
                class="max-h-28 shrink-0 overflow-auto border-b px-3 py-2 text-xs text-amber-600 dark:text-amber-400"
              >
                {{ t("changelist.reviewRequired") }}
                <div
                  v-for="warning in changes.changelists.warnings"
                  :key="warning"
                  class="mt-1 break-words"
                >
                  {{ warning }}
                </div>
              </div>
              <ChangesTree
                ref="changeTree"
                @open-diff="openDiff"
                @open-file="openFile"
                @context="onContext"
              />
            </template>
          </div>
        </Pane>
        <Pane
          :size="showMessageEditor ? commitMessageSize : 0"
          :min-size="showMessageEditor ? 22 : 0"
          :max-size="showMessageEditor ? 67 : 0"
          :aria-hidden="!showMessageEditor || undefined"
        >
          <CommitMessageEditor v-if="showMessageEditor" />
        </Pane>
      </Splitpanes>
      <div v-if="!showMessageEditor" class="shrink-0 px-2 py-1 text-[11px] text-muted-foreground">
        {{ t("commitTw.controlsHidden") }}
      </div>
    </template>

    <ContextMenuSurface
      :open="!!ctxMenu?.open"
      :anchor-x="ctxMenu?.x ?? 0"
      :anchor-y="ctxMenu?.y ?? 0"
      :width="240"
      :estimated-height="420"
      @close="closeCtx"
    >
      <template v-if="ctxMenu && !ctxMenu.header">
        <button
          role="menuitem"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('openExplorer')"
        >
          {{ t("commitTw.openExplorer") }}
        </button>
        <button
          role="menuitem"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('openTerminal')"
        >
          {{ t("commitTw.openTerminal") }}
        </button>
        <div role="separator" />
      </template>
      <template v-if="ctxMenu && !ctxMenu.header && !ctxMenu.directory">
        <button
          role="menuitem"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('showDiff')"
        >
          {{ t("commitTw.showDiff") }}
        </button>
        <button
          role="menuitem"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('showHistory')"
        >
          {{ t("commitTw.showHistory") }}
        </button>
        <button
          role="menuitem"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('openFile')"
        >
          {{ t("commitTw.openFile") }}
        </button>
        <div role="separator" />
      </template>
      <template v-if="ctxMenu && !ctxMenu.header && !ctxMenu.directory">
        <button
          role="menuitem"
          v-if="ctxMenu.section !== 'ignored'"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('commit')"
        >
          {{ t("commitTw.commitFiles") }}
        </button>
        <button
          role="menuitem"
          v-if="ctxIsTrackedChange || ctxIsUnversioned"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('rollback')"
        >
          {{ t("commitTw.rollback") }}
        </button>
        <div role="separator" />
        <button
          role="menuitem"
          v-if="changes.stagingMode && !ctxIsStaged && !ctxIsUnversioned"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('stage')"
        >
          {{ t("actions.stage") }}
        </button>
        <button
          role="menuitem"
          v-if="ctxCanUnstage"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('unstage')"
        >
          {{ t("actions.unstage") }}
        </button>
        <button
          role="menuitem"
          v-if="ctxIsUnversioned"
          type="button"
          :disabled="!ctxMenu.addPaths.length"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('add')"
        >
          {{ t("actions.addToVcs") }}
          <span v-if="ctxMenu.addPaths.length > 1" class="ml-auto pl-3 text-muted-foreground">
            ({{ ctxMenu.addPaths.length }})
          </span>
        </button>
      </template>
      <template
        v-if="!ctxMenu?.directory && (ctxShowMoveChangelist || (!changes.stagingMode && ctxMenu))"
      >
        <button
          role="menuitem"
          v-if="ctxShowMoveChangelist"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('moveChangelist')"
        >
          {{ t("commitTw.moveToChangelist") }}
        </button>
        <button
          role="menuitem"
          v-if="!changes.stagingMode"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('newChangelist')"
        >
          {{ t("changelist.new") }}
        </button>
        <button
          role="menuitem"
          v-if="ctxCanDeleteChangelist"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] text-destructive hover:bg-hover-surface"
          @click="runCtx('deleteChangelist')"
        >
          {{ t("changelist.delete") }}
        </button>
      </template>
      <template v-if="ctxMenu && !ctxMenu.header && !ctxMenu.directory">
        <div role="separator" />
        <button
          role="menuitem"
          v-if="!ctxIsUnversioned"
          type="button"
          :disabled="stashShelf.busy"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('shelve')"
        >
          {{ t("shelf.create") }}
        </button>
        <button
          role="menuitem"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('stash')"
        >
          {{ t("stash.create") }}
        </button>
        <button
          role="menuitem"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('patch')"
        >
          {{ t("commitTw.createPatch") }}
        </button>
        <div role="separator" />
        <button
          role="menuitem"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('ignore')"
        >
          {{ t("commitTw.ignore") }}
        </button>
        <button
          role="menuitem"
          v-if="ctxIsTrackedChange"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] text-destructive hover:bg-hover-surface"
          @click="runCtx('untrack')"
        >
          {{ t("commitTw.untrack") }}
        </button>
        <div role="separator" />
      </template>
      <template v-if="ctxMenu && !ctxMenu.header">
        <button
          role="menuitem"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('copyPath')"
        >
          {{ t("commitTw.copyPath") }}
        </button>
        <button
          role="menuitem"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('copyRelative')"
        >
          {{ t("commitTw.copyRelativePath") }}
        </button>
      </template>
      <div role="separator" />
      <button
        role="menuitem"
        type="button"
        class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
        :disabled="changes.loading || !workspace.isRepo"
        @click="runCtx('refresh')"
      >
        {{ t("actions.refreshStatus") }}
      </button>
    </ContextMenuSurface>
  </div>
</template>

<style scoped>
.commit-panes {
  overflow: hidden;
}
.commit-panes > :deep(.splitpanes__pane) {
  min-width: 0;
  overflow: hidden;
}
.commit-panes > :deep(.splitpanes__splitter) {
  height: 5px;
  border: 0;
  background: rgb(var(--hover-surface));
}
.commit-panes > :deep(.splitpanes__splitter:hover) {
  background: rgb(var(--workbench-accent) / 0.45);
}
.commit-panes.without-message > :deep(.splitpanes__splitter) {
  display: none;
}
</style>
