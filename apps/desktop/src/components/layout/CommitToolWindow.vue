<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useId, watch } from "vue";
import { Pane, Splitpanes } from "splitpanes";
import { useI18n } from "vue-i18n";
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Plus,
  RefreshCw,
  ListPlus,
  Eye,
  Check,
  LoaderCircle,
  Archive,
  Download,
  PackagePlus,
  Undo2,
  PanelRight,
  LocateFixed,
} from "@lucide/vue";
import EmptyState from "@/components/common/EmptyState.vue";
import ErrorState from "@/components/common/ErrorState.vue";
import Skeleton from "@/components/common/Skeleton.vue";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import StashShelfView from "@/features/stash/StashShelfView.vue";
import CommitDiffPreview from "@/features/commit/CommitDiffPreview.vue";
import { useDiffStore } from "@/stores/diffStore";
import { relativeToRoot } from "@/lib/projectFilePath";
import ChangesTree from "@/features/commit/ChangesTree.vue";
import { useAmendTree } from "@/features/commit/useAmendTree";
import CommitMessageEditor from "@/features/commit/CommitMessageEditor.vue";
import RepoStateBanner from "@/features/merge/RepoStateBanner.vue";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useChangesStore, type ChangesSection } from "@/stores/changesStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { openChangeDiff, openStagingDiff } from "@/features/commit/openChangeDiff";
import { focusCommitUi } from "@/features/commit/focusCommitUi";
import { useLayoutStore } from "@/stores/layoutStore";
import { useRewriteStore } from "@/stores/rewriteStore";
import { useSyncStore } from "@/stores/syncStore";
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
import CommitDoubleClickMenu from "@/features/commit/CommitDoubleClickMenu.vue";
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
const settings = useSettingsStore();
const rewrite = useRewriteStore();
const sync = useSyncStore();
const stashShelf = useStashShelfStore();
const files = useFileViewerStore();
const diffs = useDiffStore();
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
    if (ctxMenu.value?.addPaths.length) closeCtx();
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
const showDiffPreview = ref(false);
const amendTree = useAmendTree();
function openAmendDiff(path: string) {
  const target = amendTree.value;
  if (target?.state !== "ready") return;
  const file = target.files.find(file => file.path === path);
  if (!file) return;
  void diffs.openRevDiff(path, target.parent, target.sha, file.origPath ?? undefined);
}
const openedChangePath = computed(() => {
  const repoPath = workspace.repoPath;
  if (!repoPath) return null;
  let path: string | null = null;
  if (layout.activeEditorKind === "file") {
    const tab = files.tabs.find((tab) => tab.id === files.activeId);
    if (tab) path = relativeToRoot(tab.folderPath ?? repoPath, tab.path, repoPath);
  } else if (layout.activeEditorKind === "diff") {
    path = diffs.tabs.find((tab) => tab.id === diffs.activeId)?.path ?? null;
  }
  return path && changes.snapshot?.files.some((file) => file.path === path) ? path : null;
});
function selectOpenedFile() {
  if (openedChangePath.value) void changeTree.value?.locateFile(openedChangePath.value);
}
const showMessageEditor = computed(() => !layout.commitControlsHidden);
const commitTabs = computed(() => [
  { id: "changes", label: "toolWindows.commit" },
  ...(!workspace.isRepo
    ? []
    : stashShelf.combineTab
      ? [{ id: "combined", label: "toolWindows.stashesShelves" }]
      : [
          { id: "stash", label: "toolWindows.stash" },
          { id: "shelf", label: "toolWindows.shelf" },
        ]),
]);
const activeCommitTab = computed(() =>
  commitTabs.value.some((tab) => tab.id === layout.commitContent)
    ? layout.commitContent
    : "changes",
);
const commitTabsId = useId();
function selectCommitTab(value: string) {
  if (value === "changes" || value === "combined" || value === "stash" || value === "shelf") {
    changesViewAnchor.value = null;
    closeCtx();
    layout.commitContent = value;
  }
}
function onCommitTabKeydown(event: KeyboardEvent, index: number) {
  const count = commitTabs.value.length;
  let target: number;
  if (event.key === "ArrowRight") target = (index + 1) % count;
  else if (event.key === "ArrowLeft") target = (index + count - 1) % count;
  else if (event.key === "Home") target = 0;
  else if (event.key === "End") target = count - 1;
  else return;
  const next = commitTabs.value[target]!;
  event.preventDefault();
  selectCommitTab(next.id);
  document.getElementById(`${commitTabsId}-tab-${next.id}`)?.focus();
}
const stashContentMode = computed(() =>
  activeCommitTab.value === "changes" ? null : activeCommitTab.value,
);
const canRollbackSelected = computed(
  () => changes.selectedPaths.length > 0 && changes.selectedSection !== "ignored" && changes.selectedSection !== "conflicts",
);
const canSaveSelected = computed(() => changes.selectedPaths.length > 0 && changes.selectedSection !== "conflicts" && !stashShelf.busy);
// Reserve the measured controls plus a usable message field. Keep room for the changes tree.
const commitPanesHost = ref<HTMLDivElement | null>(null);
const commitPanesHeight = ref(0);
const messageMinimumHeight = ref(144);
const commitMessageMinSize = computed(() =>
  commitPanesHeight.value > 0
    ? Math.min(67, (messageMinimumHeight.value / Math.max(1, commitPanesHeight.value - 6)) * 100)
    : 0,
);
const preferredMessageSize = ref(38);
const commitMessageSize = computed(() =>
  Math.max(preferredMessageSize.value, commitMessageMinSize.value),
);
watch(
  commitPanesHost,
  (host, _, onCleanup) => {
    if (!host || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      commitPanesHeight.value = entry?.contentRect.height ?? 0;
    });
    observer.observe(host);
    onCleanup(() => observer.disconnect());
  },
  { flush: "post" },
);
function resizeCommitPanel(payload: { event?: Event; panes: { size: number }[] }) {
  if (payload.event && showMessageEditor.value && payload.panes[1])
    preferredMessageSize.value = payload.panes[1].size;
}

const changesViewTrigger = ref<{ $el: HTMLButtonElement } | null>(null);
const changesViewAnchor = ref<{ x: number; y: number } | null>(null);
const groupByDirectory = computed(() => settings.settings?.git?.changesListMode !== "flat");
const doubleClickOpensDiff = computed(() => settings.settings?.git?.doubleClickOpensDiff ?? null);
const changingView = ref(false);
async function saveActivationPreference(value: boolean | null) {
  changesViewAnchor.value = null;
  try {
    await settings.save((current) => ({
      ...current, git: { ...current.git, doubleClickOpensDiff: value },
    }));
  } catch (error) {
    toast({ title: t("settings.saveFailed"), description: formatErrorMessage(error), tone: "error" });
  }
}
function toggleChangesView() {
  const rect = changesViewTrigger.value?.$el.getBoundingClientRect();
  changesViewAnchor.value =
    changesViewAnchor.value || !rect ? null : { x: rect.left, y: rect.bottom + 3 };
}
async function changeView(option: "directory" | "staging" | "ignored" | "unversioned") {
  changesViewAnchor.value = null;
  if (changingView.value) return;
  changingView.value = true;
  try {
    if (option === "unversioned") changes.toggleShowUnversionedSeparately();
    else if (option === "staging") changes.toggleGroupByStaging();
    else if (option === "ignored") await changes.toggleShowIgnored();
    else
      await settings.save((current) => ({
        ...current,
        git: { ...current.git, changesListMode: groupByDirectory.value ? "flat" : "tree" },
      }));
  } catch (error) {
    toast({
      title: t("settings.saveFailed"),
      description: formatErrorMessage(error),
      tone: "error",
    });
  } finally {
    changingView.value = false;
  }
}

const ctxIsStaged = computed(() => ctxMenu.value?.section === "staged");
const unversionedPaths = computed(() => new Set(changes.unversioned.map((file) => file.path)));
const ctxIsUnversioned = computed(() => {
  const menu = ctxMenu.value;
  if (!menu || menu.section === "staged") return false;
  return menu.section === "unversioned" || (!!menu.path && !!menu.target.paths.length &&
    menu.target.paths.every((path) => unversionedPaths.value.has(path)));
});
const ctxHasRecreatedFile = computed(() =>
  !ctxIsUnversioned.value &&
  ctxMenu.value?.target.paths.some((path) => changes.recreatedPaths?.has(path)),
);
function canUnstageInChangelist(paths: string[]) {
  const files = changes.snapshot?.files ?? [];
  return (
    paths.length > 0 &&
    paths.every((path) =>
      changes.recreatedPaths?.has(path) || files.some(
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
    : !!ctxMenu.value && !ctxMenu.value.header &&
      !ctxIsUnversioned.value && canUnstageInChangelist(ctxMenu.value.target.paths),
);
const ctxIsTrackedChange = computed(
  () =>
    !!ctxMenu.value &&
    !ctxMenu.value.header &&
    !ctxMenu.value.directory &&
    !ctxIsUnversioned.value &&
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

async function runSelectedToolbarAction(action: "rollback" | "shelve" | "stash") {
  const target = captureSelection();
  if (!target.current() || !target.paths.length || target.section === "conflicts") return;
  try {
    if (action === "rollback") await rollbackSelected(target);
    else if (action === "shelve") await shelveSelected(target);
    else await stashSelected(target);
  } catch (error) {
    if (target.current()) toast({ title: formatErrorMessage(error) });
  }
}

async function updateProject() {
  const target = captureRepository();
  if (!target.current()) return;
  await runAction("Vcs.UpdateProject", {
    repoIds: workspace.toplevel ? [workspace.toplevel] : [],
    selection: {},
    source: "toolbar",
    place: "Git.Commit.Changes.Toolbar",
    folderPath: workspace.folderPath,
  });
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

function activateChange(path: string, section: ChangesSection) {
  // The docked, floating and tool-window presentations are all non-modal.
  // The separate Commit Files dialog keeps its own explicit Diff behavior.
  if (section === "ignored" || (section !== "conflicts" && doubleClickOpensDiff.value === false))
    void openFile(path, section);
  else
    void openChangeDiff(path, section, true);
}

function followCommitPreview(path: string, section: ChangesSection) {
  if (showDiffPreview.value || section === "ignored") return;
  if (layout.repositoryMode && section !== "conflicts") {
    void openChangeDiff(path, section, true);
    return;
  }
  if (layout.activeEditorKind !== "diff") return;
  if (diffs.tabs.find((tab) => tab.id === diffs.activeId)?.commitPreview)
    void openChangeDiff(path, section, true);
}

function canOpenChangeSource(path: string, section: ChangesSection) {
  if (section === "conflicts") return false;
  if (section === "staged") return changes.staged.some((file) => file.path === path && file.indexStatus !== "D");
  return !changes.snapshot?.files.some((file) => file.path === path && file.worktreeStatus === "D");
}

function openFile(path: string, section: ChangesSection) {
  if (!canOpenChangeSource(path, section)) return;
  return section === "staged" ? files.openStaged(path) : files.open(path);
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
    toast({
      title: t("actions.addToVcs"),
      description: describeGitPaths(target.paths),
    });
}

async function stageSelected(target = captureSelection()) {
  if (!target.current() || !target.paths.length) return;
  if (target.section === "unversioned") await changes.add(target.paths);
  else await changes.stage(target.paths);
  if (target.current())
    toast({
      title: t("actions.stage"),
      description: describeGitPaths(target.paths),
    });
}

async function unstageSelected(target = captureSelection()) {
  if (!target.current() || !target.paths.length) return;
  if (!target.stagingMode && !canUnstageInChangelist(target.paths)) return;
  await changes.unstage(target.paths);
  if (target.current())
    toast({
      title: t("actions.unstage"),
      description: describeGitPaths(target.paths),
    });
}

const pendingTrackedStage = shallowRef<ChangesTarget | null>(null);
const stagingTracked = computed(() => pendingTrackedStage.value?.current() ?? false);
const canStageTracked = computed(() => workspace.isRepo && changes.stagingMode && changes.unstaged.length > 0);

async function stageAllTracked() {
  if (!canStageTracked.value || stagingTracked.value) return;
  const paths = new Set<string>();
  for (const file of changes.unstaged) {
    paths.add(file.path.replace(/[\\/]$/, ""));
    if (file.worktreeStatus === "R" && file.origPath) paths.add(file.origPath);
  }
  const target = captureSelection([...paths], "unstaged");
  if (!target.current()) return;
  pendingTrackedStage.value = target;
  try {
    await changes.stage(target.paths);
    if (target.current()) toast({ title: t("commitTw.stageAllTracked"), description: describeGitPaths(target.paths) });
  } catch (error) {
    if (target.current()) toast({ title: formatErrorMessage(error) });
  } finally {
    if (pendingTrackedStage.value === target) pendingTrackedStage.value = null;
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
  const created = await changes.createChangelist(name.trim(), false);
  if (created && target.current()) toast({ title: t("changelist.new"), description: name.trim() });
}

async function ignoreSelected(target: ChangesTarget) {
  if (!target.current() || !target.paths.length) return;
  await changes.ignore(target.paths);
  if (target.current())
    toast({
      title: t("commitTw.ignored"),
      description: describeGitPaths(target.paths),
    });
}

async function stopTrackingSelected(target: ChangesTarget) {
  if (!target.current() || !target.paths.length) return;
  const choice = await openDialog<{ addToGitignore: boolean } | null>(StopTrackingDialog, {
    count: target.paths.length,
  });
  if (!choice || !target.current()) return;
  await changes.rmCached(target.paths, choice.addToGitignore);
  if (target.current())
    toast({
      title: t("commitTw.untracked"),
      description: describeGitPaths(target.paths),
    });
}

async function stashSelected(target: ChangesTarget) {
  if (!target.current() || !target.paths.length) return;
  const ok = await stashShelf.promptStash({
    paths: target.paths,
    includeUntracked: target.section === "unversioned" ||
      target.paths.some((path) => unversionedPaths.value.has(path) || changes.recreatedPaths?.has(path)),
  });
  if (!ok || !target.current()) return;
  layout.showSavedChanges("stash", stashShelf.combineTab);
}

async function shelveSelected(target: ChangesTarget) {
  if (!target.current()) return;
  if (!(await stashShelf.promptShelf(target.paths)) || !target.current()) return;
  layout.showSavedChanges("shelf", stashShelf.combineTab);
}

async function rollbackSelected(target: ChangesTarget) {
  if (!target.current() || !target.path || !target.repoId || !target.paths.length) return;
  const choice = await openDialog<{ paths: string[] } | null>(RollbackChangesDialog, {
    initialPaths: [...target.paths],
  });
  if (!choice?.paths.length || !target.current()) return;
  const paths = [...new Set(choice.paths)];
  const selected = new Set(paths);
  const recreated = new Set(paths.filter((path) => changes.recreatedPaths?.has(path)));
  const candidates = [...changes.staged, ...changes.unstaged, ...changes.unversioned];
  const newPaths = new Set(
    candidates
      .filter(
        (file) =>
          selected.has(file.path) &&
          !recreated.has(file.path) &&
          !file.origPath &&
          (file.kind === "untracked" || file.indexStatus === "A" || file.worktreeStatus === "A"),
      )
      .map((file) => file.path),
  );
  if (newPaths.size || recreated.size) {
    const warnings = [];
    if (recreated.size)
      warnings.push(t("commitTw.rollbackRecreatedConfirm", { paths: describeGitPaths([...recreated]) }));
    if (newPaths.size)
      warnings.push(t("commitTw.rollbackNewFilesConfirm", { count: newPaths.size }));
    const confirmed = await confirmDialog({
      title: t("commitTw.rollbackTitle"),
      message: warnings.join(" "),
      confirmLabel: t("commitTw.rollbackContinue"),
      destructive: true,
    });
    if (!confirmed || !target.current()) return;
    if (paths.some((path) => recreated.has(path) !== !!changes.recreatedPaths?.has(path))) {
      toast({ title: t("commitTw.rollbackChanged") });
      return;
    }
  }
  const editors = beginWorktreeRestore(target.path, paths);
  try {
    // Freeze the section as well as paths: confirmation may outlive selection.
    if (target.stagingMode && target.section === "staged") {
      const stagedSet = new Set(changes.staged.map((file) => file.path));
      const stagedPaths = paths.filter((path) =>
        stagedSet.has(path) && !newPaths.has(path) && !recreated.has(path),
      );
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
  toast({
    title: t("commitTw.rollbackDone"),
    description: describeGitPaths(paths),
  });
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
      !header && !payload.directory && payload.path && payload.section !== "staged"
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
    !["openExplorer", "openTerminal", "copyPath", "copyRelative", "refresh", "resolveConflicts"].includes(action)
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
      case "resolveConflicts":
        await runAction("Git.ResolveConflicts", {
          repoIds: target.repoId ? [target.repoId] : [],
          selection: {},
          source: "context",
          place: "changes",
          folderPath: workspace.folderPath,
        });
        break;
      case "showDiff":
        if (path && target.section) await openChangeDiff(path, target.section);
        break;
      case "showThreeSideDiff":
        if (path && changes.stagingMode && target.section !== "conflicts" && target.section !== "ignored")
          await openStagingDiff(path, target.paths);
        break;
      case "showHistory":
        if (path) await history.openFileHistory(path);
        break;
      case "openFile":
        if (path && target.section) await openFile(path, target.section);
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
    <div class="flex min-h-0 flex-1 flex-col">
      <div
        class="flex min-h-8 shrink-0 flex-wrap items-center gap-0.5 border-b px-1 py-0.5 [container-type:inline-size]"
        :aria-label="t('toolWindows.commit')"
        role="tablist"
        data-commit-header
      >
        <button
          v-for="(tab, index) in commitTabs"
          :id="`${commitTabsId}-tab-${tab.id}`"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-selected="activeCommitTab === tab.id"
          :aria-controls="`${commitTabsId}-panel-${tab.id}`"
          :tabindex="activeCommitTab === tab.id ? 0 : -1"
          class="min-h-6 max-w-full shrink-0 rounded-md px-2 text-xs whitespace-normal [overflow-wrap:anywhere] hover:bg-hover-surface focus-visible:outline-ring aria-selected:bg-[rgb(var(--accent-tone)/0.14)] aria-selected:ring-1 aria-selected:ring-inset aria-selected:ring-[rgb(var(--accent-tone)/0.50)]"
          @click="selectCommitTab(tab.id)"
          @keydown="onCommitTabKeydown($event, index)"
        >
          {{ t(tab.label) }}
        </button>
      </div>
      <div
        v-show="activeCommitTab === 'changes'"
        :id="`${commitTabsId}-panel-changes`"
        role="tabpanel"
        :aria-labelledby="`${commitTabsId}-tab-changes`"
        class="flex min-h-0 flex-1 flex-col outline-none [container-type:inline-size]"
      >
        <div
          class="flex min-h-8 shrink-0 flex-wrap items-center gap-x-2 gap-y-0 px-1.5 py-0.5"
          role="toolbar"
          :aria-label="t('commitTw.changesTree')"
          data-commit-toolbar
        >
          <div class="flex max-w-full flex-wrap items-center gap-0.5" data-commit-toolbar-primary>
            <Tip anchor-to-toolbar :text="refreshStatusLabel">
              <Button
                variant="ghost"
                size="icon"
                class="h-7 w-7 shrink-0"
                :aria-label="refreshStatusLabel"
                :aria-busy="changes.loading"
                :aria-disabled="changes.loading || !workspace.isRepo"
                :disabled="!workspace.isRepo"
                @click="refreshStatus"
              >
                <RefreshCw
                  aria-hidden="true"
                  class="h-3.5 w-3.5"
                  :class="{
                    'animate-spin motion-reduce:animate-none': changes.loading,
                  }"
                />
              </Button>
            </Tip>
            <Tip v-if="changes.stagingMode" anchor-to-toolbar :text="t('commitTw.stageAllTracked')">
              <Button
                variant="ghost"
                size="icon"
                class="h-7 w-7 shrink-0"
                :aria-label="t('commitTw.stageAllTracked')"
                :disabled="!canStageTracked && !stagingTracked"
                :aria-disabled="stagingTracked || !canStageTracked"
                :aria-busy="stagingTracked"
                @click="stageAllTracked"
              >
                <LoaderCircle
                  v-if="stagingTracked"
                  aria-hidden="true"
                  class="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                />
                <Plus v-else aria-hidden="true" class="h-3.5 w-3.5" />
              </Button>
            </Tip>
            <Tip anchor-to-toolbar :text="t('commitTw.rollback')">
              <Button
                variant="ghost"
                size="icon"
                class="h-7 w-7 shrink-0"
                data-commit-toolbar-action="rollback"
                :aria-label="t('commitTw.rollback')"
                :disabled="!canRollbackSelected"
                @click="runSelectedToolbarAction('rollback')"
              >
                <Undo2 aria-hidden="true" class="h-3.5 w-3.5" />
              </Button>
            </Tip>
            <Tip v-if="!changes.stagingMode" anchor-to-toolbar :text="t('changelist.new')">
              <Button
                variant="ghost"
                size="icon"
                class="h-7 w-7 shrink-0"
                :aria-label="t('changelist.new')"
                @click="newChangelist()"
              >
                <ListPlus aria-hidden="true" class="h-3.5 w-3.5" />
              </Button>
            </Tip>
            <Tip anchor-to-toolbar :text="t('shelf.create')">
              <Button
                variant="ghost"
                size="icon"
                class="h-7 w-7 shrink-0"
                data-commit-toolbar-action="shelve"
                :aria-label="t('shelf.create')"
                :disabled="!canSaveSelected"
                @click="runSelectedToolbarAction('shelve')"
              >
                <Archive aria-hidden="true" class="h-3.5 w-3.5" />
              </Button>
            </Tip>
            <Tip v-if="changes.stagingMode" anchor-to-toolbar :text="t('stash.create')">
              <Button
                variant="ghost"
                size="icon"
                class="h-7 w-7 shrink-0"
                data-commit-toolbar-action="stash"
                :aria-label="t('stash.create')"
                :disabled="!canSaveSelected"
                @click="runSelectedToolbarAction('stash')"
              >
                <PackagePlus aria-hidden="true" class="h-3.5 w-3.5" />
              </Button>
            </Tip>
            <Tip anchor-to-toolbar :text="sync.updating ? t('syncUi.updatingProject') : t('actions.updateProject')">
              <Button
                variant="ghost"
                size="icon"
                class="h-7 w-7 shrink-0"
                data-commit-toolbar-action="update"
                :aria-label="sync.updating ? t('syncUi.updatingProject') : t('actions.updateProject')"
                :aria-busy="sync.updating"
                :disabled="!workspace.isRepo || sync.updating"
                @click="updateProject"
              >
                <LoaderCircle v-if="sync.updating" aria-hidden="true" class="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                <Download v-else aria-hidden="true" class="h-3.5 w-3.5" />
              </Button>
            </Tip>
            <Button
              ref="changesViewTrigger"
              variant="ghost"
              size="icon"
              class="h-7 w-7 shrink-0"
              :aria-label="t('log.viewOptions')"
              :title="t('log.viewOptions')"
              aria-haspopup="menu"
              :aria-expanded="!!changesViewAnchor"
              @click="toggleChangesView"
            >
              <Eye aria-hidden="true" class="h-3.5 w-3.5" />
            </Button>
            <ContextMenuSurface
              :open="!!changesViewAnchor"
              :anchor-x="changesViewAnchor?.x ?? 0"
              :anchor-y="changesViewAnchor?.y ?? 0"
              :width="224"
              :estimated-height="changes.stagingMode ? 163 : 191"
              :label="t('log.viewOptions')"
              prefer-below
              :resolve-return-focus="() => changesViewTrigger?.$el ?? null"
              @close="changesViewAnchor = null"
            >
              <div class="px-2 py-1 text-xs text-muted-foreground">
                {{ t("commitTw.viewGroupBy") }}
              </div>
              <button
                type="button"
                role="menuitemcheckbox"
                :aria-checked="groupByDirectory"
                class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px]"
                @click="changeView('directory')"
              >
                <span class="size-3.5"
                  ><Check v-if="groupByDirectory" aria-hidden="true" class="size-3.5"
                /></span>
                {{ t("commitTw.viewDirectory") }}
              </button>
              <button
                v-if="!changes.stagingMode"
                type="button"
                role="menuitemcheckbox"
                :aria-checked="changes.groupByStaging"
                class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px]"
                @click="changeView('staging')"
              >
                <span class="size-3.5"><Check v-if="changes.groupByStaging" aria-hidden="true" class="size-3.5" /></span>
                {{ t("commitTw.viewStagingState") }}
              </button>
              <div role="separator" />
              <button
                type="button"
                role="menuitemcheckbox"
                :aria-checked="changes.showUnversionedSeparately"
                class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px]"
                @click="changeView('unversioned')"
              >
                <span class="size-3.5"><Check v-if="changes.showUnversionedSeparately" aria-hidden="true" class="size-3.5" /></span>
                {{ t("commitTw.showUnversionedSeparately") }}
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                :aria-checked="changes.showIgnoredFiles ?? false"
                :disabled="!workspace.isRepo"
                class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px]"
                @click="changeView('ignored')"
              >
                <span class="size-3.5"
                  ><Check v-if="changes.showIgnoredFiles" aria-hidden="true" class="size-3.5"
                /></span>
                {{ t("settings.fields.showIgnoredFiles") }}
              </button>
              <div role="separator" />
              <CommitDoubleClickMenu :value="doubleClickOpensDiff" @select="saveActivationPreference" />
            </ContextMenuSurface>
            <Tip anchor-to-toolbar :text="t('commitTw.previewDiff')">
              <Button
                variant="ghost"
                size="icon"
                class="h-7 w-7 shrink-0"
                :aria-label="t('commitTw.previewDiff')"
                :aria-pressed="showDiffPreview"
                :class="{ 'bg-accent': showDiffPreview }"
                :disabled="!workspace.isRepo"
                @click="showDiffPreview = !showDiffPreview"
              >
                <PanelRight aria-hidden="true" class="size-3.5" />
              </Button>
            </Tip>
          </div>
          <div class="ml-auto flex max-w-full flex-wrap items-center gap-0.5" data-commit-toolbar-view>
            <Tip anchor-to-toolbar :text="t('commitTw.selectOpenedFile')">
              <Button
                variant="ghost"
                size="icon"
                class="h-7 w-7 shrink-0"
                :aria-label="t('commitTw.selectOpenedFile')"
                :disabled="!openedChangePath"
                @click="selectOpenedFile"
              >
                <LocateFixed aria-hidden="true" class="size-3.5" />
              </Button>
            </Tip>
            <Tip v-if="changeTree" anchor-to-toolbar :text="t('commitTw.expandAll')">
              <Button
                variant="ghost"
                size="icon"
                class="h-7 w-7 shrink-0"
                :aria-label="t('commitTw.expandAll')"
                @click="changeTree?.expandAll()"
              >
                <ChevronsUpDown aria-hidden="true" class="h-3.5 w-3.5" />
              </Button>
            </Tip>
            <Tip v-if="changeTree" anchor-to-toolbar :text="t('commitTw.collapseAll')">
              <Button
                variant="ghost"
                size="icon"
                class="h-7 w-7 shrink-0"
                :aria-label="t('commitTw.collapseAll')"
                @click="changeTree?.collapseAll()"
              >
                <ChevronsDownUp aria-hidden="true" class="h-3.5 w-3.5" />
              </Button>
            </Tip>
          </div>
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
        <ErrorState
          v-else-if="changes.error"
          :message="t('empty.statusFailed')"
          :title="changes.error"
        >
          <Button size="sm" variant="outline" @click="refreshStatus">{{ t("empty.retry") }}</Button>
        </ErrorState>
        <template v-else>
          <RepoStateBanner />
          <div ref="commitPanesHost" class="min-h-0 flex-1">
            <Splitpanes
              horizontal
              class="commit-panes h-full"
              :class="{ 'without-message': !showMessageEditor }"
              :maximize-panes="false"
              @resized="resizeCommitPanel"
            >
              <Pane :size="showMessageEditor ? 100 - commitMessageSize : 100" :min-size="33">
                <Splitpanes class="commit-preview-layout h-full" :maximize-panes="false">
                  <Pane :size="showDiffPreview ? 62 : 100" :min-size="40">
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
                          :preview-diff="showDiffPreview"
                          :amend-tree="amendTree"
                          @open-amend-diff="openAmendDiff"
                          @open-diff="activateChange"
                          @follow-preview="followCommitPreview"
                          @open-file="openFile"
                          @context="onContext"
                        />
                      </template>
                    </div>
                  </Pane>
                  <Pane v-if="showDiffPreview" :size="38" :min-size="20">
                    <CommitDiffPreview v-if="activeCommitTab === 'changes'" />
                  </Pane>
                </Splitpanes>
              </Pane>
              <Pane
                :size="showMessageEditor ? commitMessageSize : 0"
                :min-size="showMessageEditor ? commitMessageMinSize : 0"
                :max-size="showMessageEditor ? 67 : 0"
                :aria-hidden="!showMessageEditor || undefined"
              >
                <CommitMessageEditor v-if="showMessageEditor" @minimum-height="messageMinimumHeight = $event" />
              </Pane>
            </Splitpanes>
          </div>
          <div
            v-if="!showMessageEditor"
            class="shrink-0 px-2 py-1 text-[11px] text-muted-foreground"
          >
            {{ t("commitTw.controlsHidden") }}
          </div>
        </template>
      </div>
      <div
        v-for="tab in commitTabs.filter((tab) => tab.id !== 'changes')"
        v-show="tab.id === stashContentMode"
        :id="`${commitTabsId}-panel-${tab.id}`"
        :key="tab.id"
        role="tabpanel"
        :aria-labelledby="`${commitTabsId}-tab-${tab.id}`"
        class="min-h-0 flex-1 outline-none"
      >
        <StashShelfView
          v-if="stashContentMode && tab.id === stashContentMode"
          :mode="stashContentMode"
          embedded
        />
      </div>
    </div>

    <ContextMenuSurface
      :open="!!ctxMenu?.open"
      :anchor-x="ctxMenu?.x ?? 0"
      :anchor-y="ctxMenu?.y ?? 0"
      :width="240"
      :estimated-height="420"
      @close="closeCtx"
    >
      <template v-if="ctxMenu?.section === 'conflicts'">
        <button
          role="menuitem"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('resolveConflicts')"
        >
          {{ t("actions.resolveConflicts") }}
        </button>
        <div role="separator" />
      </template>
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
          v-if="changes.stagingMode && ctxMenu.section !== 'conflicts' && ctxMenu.section !== 'ignored'"
          @click="runCtx('showThreeSideDiff')"
        >
          {{ t("diff.showThreeSide") }}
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
          :disabled="!ctxMenu.target.paths[0] || !canOpenChangeSource(ctxMenu.target.paths[0], ctxMenu.section)"
          @click="runCtx('openFile')"
        >
          {{ t(ctxIsStaged ? "editor.openStagedVersion" : "commitTw.openFile") }}
        </button>
        <div role="separator" />
      </template>
      <template v-if="ctxMenu && ctxMenu.section !== 'conflicts' && !ctxMenu.header && !ctxMenu.directory">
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
          v-if="ctxMenu.addPaths.length"
          type="button"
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
        v-if="ctxMenu?.section !== 'conflicts' && !ctxMenu?.directory && (ctxShowMoveChangelist || (!changes.stagingMode && ctxMenu))"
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
      <template v-if="ctxMenu && ctxMenu.section !== 'conflicts' && !ctxMenu.header && !ctxMenu.directory">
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
        <div v-if="!ctxHasRecreatedFile" role="separator" />
        <button
          v-if="!ctxHasRecreatedFile"
          role="menuitem"
          type="button"
          class="flex w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-hover-surface"
          @click="runCtx('ignore')"
        >
          {{ t("commitTw.ignore") }}
        </button>
        <button
          role="menuitem"
          v-if="ctxIsTrackedChange && !ctxHasRecreatedFile"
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
/* Fit both labels at the usual minimum dock width before wrapping. */
@container (max-width: 182px) {
  [data-commit-header] > [role="tab"] {
    padding-inline: 3px;
  }
}
/* Keep the two groups on one line while each icon still has a 24px target. */
@container (width < 346px) {
  [data-commit-toolbar] {
    padding-inline: 4px;
    column-gap: 4px;
  }
  [data-commit-toolbar-primary],
  [data-commit-toolbar-view] {
    flex: 1 1 min-content;
    flex-wrap: nowrap;
    gap: 0;
  }
  [data-commit-toolbar-view] {
    justify-content: flex-end;
  }
  [data-commit-toolbar] button {
    flex: 1 1 24px;
    width: 24px;
    min-width: 24px;
    max-width: 28px;
  }
}
/* Once the primary group itself would wrap, flow all icons in DOM order. */
@container (width < 200px) {
  [data-commit-toolbar] {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(24px, 1fr));
    justify-items: center;
    gap: 2px 0;
  }
  [data-commit-toolbar-primary],
  [data-commit-toolbar-view] {
    display: contents;
  }
  [data-commit-toolbar] button {
    width: 100%;
    height: 24px;
  }
}
/* Keep locate, expand and collapse together at the end of the last row. */
@container (80px <= width < 200px) {
  [data-commit-toolbar-view] > button:first-of-type {
    grid-column: -4;
  }
}
.commit-panes {
  overflow: hidden;
}
.commit-panes > :deep(.splitpanes__pane) {
  min-width: 0;
  overflow: hidden;
}
.commit-panes.without-message > :deep(.splitpanes__splitter) {
  display: none;
}
</style>
