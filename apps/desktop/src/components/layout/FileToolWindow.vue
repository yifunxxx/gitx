<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import { useI18n } from "vue-i18n";
import {
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronDown,
  ChevronRight,
  Crosshair,
  FilePlus,
  FolderGit2,
  FolderPlus,
  LoaderCircle,
  RefreshCw,
  Search,
  Trash2,
} from "@lucide/vue";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import EmptyState from "@/components/common/EmptyState.vue";
import ErrorState from "@/components/common/ErrorState.vue";
import VirtualList from "@/components/common/VirtualList.vue";
import FileTypeIcon from "@/components/files/FileTypeIcon.vue";
import FileRootSelector from "@/features/file-tree/FileRootSelector.vue";
import { owningRepository } from "@/features/file-tree/fileRepository";
import { useFileTreeStore } from "@/stores/fileTreeStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useLayoutStore } from "@/stores/layoutStore";
import { useChangesStore } from "@/stores/changesStore";
import { useFileViewerStore } from "@/stores/fileViewerStore";
import { useDiffStore } from "@/stores/diffStore";
import { useFileOperationsStore } from "@/stores/fileOperationsStore";
import {
  activeFileDrag,
  currentFileDrag,
  endFileDrag,
  matchesFileDrag,
  startFileDrag,
  validFileDrop,
} from "@/features/file-tree/fileDrag";
import type { FsOperation } from "@/lib/backend";
import { useHistoryStore } from "@/stores/historyStore";
import { openChangeDiff } from "@/features/commit/openChangeDiff";
import { statusClass } from "@/features/commit/statusColor";
import { changeLocation } from "@/features/commit/changeLocation";
import {
  projectFileDiffSection,
  projectFileStatusLabel,
  aggregateFolderChanges,
} from "@/features/file-tree/projectFileStatus";
import { relativeToRoot } from "@/lib/projectFilePath";
import { folderDisplayName } from "@/lib/workspacePath";
import { requestTerminalDirectory } from "@/features/terminal/terminalDirectoryRequest";
import { commands } from "@/lib/backend/bindings";
import { markContextHandled } from "@/lib/contextMenu";
import { formatErrorMessage } from "@/lib/errors";
import { isTauri } from "@/lib/utils";
import { writeClipboardText } from "@/lib/clipboard";
import { toast } from "@/composables/useToast";

type FileRow = ReturnType<typeof useFileTreeStore>["rows"][number];
type FileAction =
  | "openFile"
  | "showDiff"
  | "showHistory"
  | "openExplorer"
  | "openTerminal"
  | "copyPath"
  | "copyRelativePath";
const { t } = useI18n();
const files = useFileTreeStore();
const workspace = useWorkspaceStore();
const layout = useLayoutStore();
const changes = useChangesStore();
const viewer = useFileViewerStore();
const diffs = useDiffStore();
const operations = useFileOperationsStore();
const history = useHistoryStore();
const locating = ref(false);
const projectOpen = ref(true);
const projectName = computed(() => folderDisplayName(workspace.folderPath) ?? workspace.folderPath);
const projectTreeId = useId();
watch(() => [workspace.folderPath, workspace.appliedOpenToken()], () => { projectOpen.value = true; });
function toggleProject() {
  projectOpen.value = !projectOpen.value;
  if (!projectOpen.value) {
    invalidateLocate();
    closeMenu();
  }
}
function expandLoaded() {
  projectOpen.value = true;
  files.expandLoadedFolders();
}
function collapseLoaded() {
  files.collapseLoadedFolders();
  closeMenu();
}
let locateRequest = 0;
const tree = ref<HTMLElement | null>(null);
const list = ref<{
  el: HTMLElement | null;
  scrollToIndex(index: number, align?: "nearest" | "center"): void;
  isIndexVisible(index: number): boolean;
} | null>(null);
const prefix = useId();
let disposed = false;
// After the user scrolls the tree, focus reclaim (mousedown before click, Tab,
// or editor→tree) must not yank the viewport back to the prior selection.
let suppressSelectionScroll = false;
function onTreeListScroll() {
  suppressSelectionScroll = true;
}
function ensureSelectionVisible() {
  if (suppressSelectionScroll) return;
  list.value?.scrollToIndex(currentIndex.value);
}
function revealSelection(index = currentIndex.value) {
  suppressSelectionScroll = false;
  list.value?.scrollToIndex(index);
}
function locatedRowNearCenter(index: number) {
  const port = list.value?.el;
  const row = files.rows[index];
  if (!port || !row) return false;
  const node = port.querySelector<HTMLElement>(`[data-path="${CSS.escape(row.path)}"]`);
  if (!node) return false;
  const rowBox = node.getBoundingClientRect();
  const viewBox = port.getBoundingClientRect();
  if (viewBox.height <= 0) return false;
  if (rowBox.bottom <= viewBox.top || rowBox.top >= viewBox.bottom) return false;
  const slack = Math.max(rowBox.height, viewBox.height * 0.1);
  return Math.abs((rowBox.top + rowBox.bottom) / 2 - (viewBox.top + viewBox.bottom) / 2) <= slack;
}
function revealLocatedFile(index: number) {
  suppressSelectionScroll = false;
  if (locatedRowNearCenter(index)) return;
  list.value?.scrollToIndex(index, "center");
}
const visible = computed(() => layout.activeLeftTab === "file" && layout.leftOpen);
const currentIndex = computed(() =>
  files.selectedPath ? (files.rowPositions.get(files.selectedPath) ?? 0) : 0,
);
function visibleRow(path: string) {
  const index = files.rowPositions.get(path);
  return index === undefined ? undefined : files.rows[index];
}
const current = computed(() => files.rows[currentIndex.value]);
// Share membership across the visible rows and batch actions. Scanning the
// selection array for every project row makes Select All + menu/drag quadratic.
const selectedPathSet = computed(() => new Set(files.selectedPaths));
const selectedRows = computed(() => {
  const selected = selectedPathSet.value;
  if (!projectOpen.value || !selected.size) return [];
  const rows = files.rows;
  // Resolve sparse selections in display order without scanning the tree.
  // For a large range or Select All, a single pass is cheaper than sorting.
  if (selected.size * Math.log2(selected.size + 1) >= rows.length)
    return rows.filter((row) => selected.has(row.path));
  const indices: number[] = [];
  for (const path of selected) {
    const index = files.rowPositions.get(path);
    if (index !== undefined) indices.push(index);
  }
  return indices.sort((a, b) => a - b).map((index) => rows[index]!);
});
const dropTarget = ref<string | null>(null);
let expandTimer: ReturnType<typeof setTimeout> | undefined;
const rowId = (row: FileRow) => `${prefix}-${encodeURIComponent(row.key)}`;
const activeDescendant = computed(() =>
  current.value && list.value?.isIndexVisible(currentIndex.value)
    ? rowId(current.value)
    : undefined,
);
const statuses = computed(
  () =>
    new Map(
      changes.snapshot?.repoId === workspace.repoId
        ? changes.snapshot.files.map((file) => [file.path, file])
        : [],
    ),
);
const folderChanges = computed(() =>
  workspace.folderPath && workspace.repoPath
    ? aggregateFolderChanges([...statuses.value.values()], workspace.repoPath, workspace.folderPath)
    : new Map<string, number>(),
);

async function refreshFiles() {
  // The tree and its Git decorations have independent data sources.
  await Promise.all([files.refreshExpanded(), ...(workspace.isRepo ? [changes.refresh()] : [])]);
}

function repoPath(row: FileRow) {
  const repository = owner(row);
  if (repository && repository.id !== workspace.repoId) return null;
  return workspace.isRepo && workspace.folderPath && workspace.repoPath
    ? relativeToRoot(workspace.folderPath, row.path, workspace.repoPath)
    : null;
}
function owner(row: FileRow) {
  return workspace.folderPath
    ? owningRepository(workspace.folderPath, row.path, workspace.roots ?? [])
    : undefined;
}
function change(row: FileRow) {
  const path = repoPath(row);
  return row.kind === "file" && path ? statuses.value.get(path) : undefined;
}
function canHistory(row: FileRow) {
  return (
    row.kind === "file" &&
    !!repoPath(row) &&
    !["untracked", "ignored", "added"].includes(change(row)?.kind ?? "")
  );
}

/** Map the active editor/diff tab onto a path relative to the File tree root. */
function activeEditorTreePath(): string | null {
  const folder = workspace.folderPath;
  if (!folder) return null;
  if (layout.activeEditorKind === "file") {
    const tab = viewer.activeId ? viewer.tabs.find((item) => item.id === viewer.activeId) : null;
    if (!tab) return null;
    const root = tab.folderPath ?? workspace.repoPath;
    if (!root) return null;
    return relativeToRoot(root, tab.path, folder);
  }
  if (layout.activeEditorKind === "diff") {
    const tab = diffs.activeId ? diffs.tabs.find((item) => item.id === diffs.activeId) : null;
    if (!tab?.path || !workspace.repoPath) return null;
    return relativeToRoot(workspace.repoPath, tab.path, folder);
  }
  return null;
}
const canLocateCurrent = computed(
  () => !!activeEditorTreePath() && !operations.busy && !locating.value,
);

function invalidateLocate() {
  ++locateRequest;
  locating.value = false;
}
watch(
  () => [
    workspace.folderPath,
    workspace.repoId,
    workspace.navigationToken(),
    workspace.appliedOpenToken(),
    visible.value,
    layout.activeEditorKind,
    viewer.activeId,
    diffs.activeId,
    activeEditorTreePath(),
  ],
  invalidateLocate,
  { flush: "sync" },
);

async function locateCurrentFile() {
  const target = activeEditorTreePath();
  if (!target || locating.value || operations.busy) {
    toast({ title: t("fileTree.locateUnavailable") });
    return;
  }
  layout.showLeftTab("file");
  projectOpen.value = true;
  const request = ++locateRequest;
  const current = () => !disposed && request === locateRequest;
  const focused = document.activeElement;
  locating.value = true;
  try {
    const found = await files.revealPath(target, current);
    if (!current()) return;
    if (!found) {
      toast({ title: t("fileTree.locateUnavailable") });
      return;
    }
    await nextTick();
    if (!current()) return;
    const index = files.rowPositions.get(target);
    if (index !== undefined) revealLocatedFile(index);
    // Browsers blur a button when it becomes disabled. That blur still belongs
    // to this request; focus moved to another control must be left untouched.
    if (
      document.activeElement === focused ||
      (document.activeElement === document.body &&
        focused instanceof HTMLButtonElement &&
        focused.disabled)
    )
      tree.value?.focus({ preventScroll: true });
  } finally {
    if (current()) locating.value = false;
  }
}

type Menu = { row: FileRow; x: number; y: number; current: () => boolean; folder: string };
const menu = ref<Menu | null>(null);
function closeMenu() {
  menu.value = null;
}
watch(
  () => [
    workspace.folderPath,
    workspace.repoId,
    workspace.navigationToken(),
    workspace.appliedOpenToken(),
    visible.value,
  ],
  () => {
    closeMenu();
    clearDrop();
    if (
      activeFileDrag.value &&
      !currentFileDrag(workspace.folderPath, workspace.navigationToken(), workspace.appliedOpenToken())
    )
      endFileDrag();
    if (visible.value && workspace.folderPath) void files.loadRoot();
  },
  { immediate: true, flush: "sync" },
);
watch(
  [() => files.rows, () => files.rowPositions],
  ([rows, positions], [previous, previousPositions]) => {
    if (menu.value && !menu.value.current()) closeMenu();
    // A refresh can replace a file with a directory of the same name or
    // remove just one member of the batch. Never retarget a pending move.
    if (
      activeFileDrag.value?.paths.some((path) => {
        const before = previousPositions.get(path);
        const after = positions.get(path);
        return before === undefined || after === undefined || previous[before]!.key !== rows[after]!.key;
      })
    )
      endFileDrag();
  },
  { flush: "sync" },
);
onBeforeUnmount(() => {
  disposed = true;
  invalidateLocate();
  closeMenu();
  clearDrop();
  endFileDrag();
});

function capture(row: FileRow) {
  const folder = workspace.folderPath;
  const repository = workspace.repoId;
  const navigation = workspace.navigationToken();
  if (!folder) return;
  return {
    folder,
    current: () =>
      !disposed &&
      folder === workspace.folderPath &&
      repository === workspace.repoId &&
      navigation === workspace.navigationToken() &&
      visibleRow(row.path)?.key === row.key,
  };
}

async function runAction(action: FileAction, row: FileRow, source = capture(row)) {
  if (!source?.current()) return;
  const path = repoPath(row);
  try {
    switch (action) {
      case "openFile":
        if (row.kind === "file") await viewer.open(row.path, { folderPath: source.folder });
        break;
      case "showDiff": {
        const section = projectFileDiffSection(change(row));
        if (row.kind === "file" && path && section) await openChangeDiff(path, section);
        break;
      }
      case "showHistory":
        if (path && canHistory(row)) await history.openFileHistory(path);
        break;
      case "copyPath":
      case "copyRelativePath": {
        const text =
          action === "copyRelativePath"
            ? row.path
            : changeLocation(source.folder, row.path, row.kind === "directory").path;
        await writeClipboardText(text);
        if (source.current()) toast({ title: t("commitTw.copiedPath"), description: text });
        break;
      }
      case "openExplorer":
      case "openTerminal": {
        if (!isTauri()) {
          toast({ title: t("terminal.desktopOnly") });
          break;
        }
        const location = changeLocation(source.folder, row.path, row.kind === "directory");
        if (action === "openExplorer") {
          if (row.kind === "directory") await commands.workspaceOpenDirectory(location.path);
          else await revealItemInDir(location.path);
        } else {
          requestTerminalDirectory(location.cwd, source.current);
          layout.bottomOpen = true;
          layout.activeBottomTab = "terminal";
        }
        break;
      }
    }
  } catch (error) {
    if (source.current())
      toast({ title: t("fileTree.actionFailed"), description: formatErrorMessage(error) });
  }
}

function select(row: FileRow, event?: MouseEvent | KeyboardEvent) {
  invalidateLocate();
  files.select(row.path, { toggle: event?.ctrlKey || event?.metaKey, range: event?.shiftKey });
  tree.value?.focus({ preventScroll: true });
}
function click(row: FileRow, event: MouseEvent, disclosure = false) {
  // A double-click sends two clicks before dblclick. Apply the selection or
  // disclosure on the first press, including keyboard clicks (detail 0).
  if (event.detail > 1) return;
  select(row, disclosure ? undefined : event);
  if (row.kind === "directory" && (disclosure || !(event.ctrlKey || event.metaKey || event.shiftKey)))
    void files.toggle(row.path);
}
function selectContextTarget(row: FileRow) {
  invalidateLocate();
  if (!selectedPathSet.value.has(row.path)) select(row);
  else files.selectedPath = row.path;
}
function openMenu(row: FileRow, event: MouseEvent) {
  markContextHandled(event);
  selectContextTarget(row);
  const source = capture(row);
  if (source) menu.value = { row, x: event.clientX, y: event.clientY, ...source };
}
async function menuAction(action: FileAction) {
  const target = menu.value;
  const rows = selectedRows.value;
  closeMenu();
  if (!target?.current()) return;
  if (action === "copyPath" || action === "copyRelativePath") {
    const text = rows
      .map((row) =>
        action === "copyRelativePath"
          ? row.path
          : changeLocation(target.folder, row.path, row.kind === "directory").path,
      )
      .join("\n");
    try {
      await writeClipboardText(text);
      if (target.current()) toast({ title: t("commitTw.copiedPath"), description: text, tone: "success" });
    } catch (error) {
      if (target.current())
        toast({ title: t("fileTree.actionFailed"), description: formatErrorMessage(error) });
    }
  } else if (action === "openExplorer" && rows.length > 1) {
    if (!isTauri()) {
      toast({ title: t("terminal.desktopOnly") });
      return;
    }
    try {
      await revealItemInDir(
        rows.map((row) => changeLocation(target.folder, row.path, row.kind === "directory").path),
      );
    } catch (error) {
      if (target.current())
        toast({ title: t("fileTree.actionFailed"), description: formatErrorMessage(error) });
    }
  } else if (action === "openFile") {
    for (const row of rows) {
      if (!target.current()) break;
      await runAction(action, row, target);
    }
  } else await runAction(action, target.row, target);
}
function operate(operation: FsOperation, row?: FileRow) {
  closeMenu();
  if (operation === "createFile" || operation === "createDirectory") {
    const parent =
      row?.kind === "directory" ? row.path : (row?.path.split("/").slice(0, -1).join("/") ?? "");
    void operations.run(operation, [parent]);
  } else if (row) {
    const selected = selectedRows.value.map((item) => item.path);
    // Focus can remain on a deselected row or fall back after a refresh.
    // Batch operations must use the explicit selection, like the toolbar.
    const paths = operation === "rename" ? [row.path] : selected;
    if (!paths.length) return;
    void operations.run(operation, paths);
  }
}
async function selectIndex(index: number, event?: KeyboardEvent) {
  const row = files.rows[Math.min(Math.max(index, 0), files.rows.length - 1)];
  if (!row) return;
  select(row, event);
  await nextTick();
  if (!disposed && current.value?.key === row.key) revealSelection(currentIndex.value);
}
function onKeydown(event: KeyboardEvent) {
  if (
    event.target === event.currentTarget &&
    !event.isComposing &&
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    event.key.toLowerCase() === "a"
  ) {
    event.preventDefault();
    event.stopPropagation();
    invalidateLocate();
    files.selectAll();
    return;
  }
  if (
    event.target !== event.currentTarget ||
    event.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey
  )
    return;
  const row = current.value;
  if (!row) return;
  if (event.key === "Delete" && !event.shiftKey) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) operate("delete", row);
    return;
  }
  if (event.key === "F2" && !event.shiftKey) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat && selectedRows.value.length === 1) operate("rename", selectedRows.value[0]);
    return;
  }
  if ((event.key === "F10" && event.shiftKey) || (event.key === "ContextMenu" && !event.shiftKey)) {
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    selectContextTarget(row);
    const source = capture(row);
    const bounds =
      document.getElementById(rowId(row))?.getBoundingClientRect() ??
      tree.value?.getBoundingClientRect();
    if (source && bounds) menu.value = { row, x: bounds.left + 24, y: bounds.bottom, ...source };
    return;
  }
  if (
    (event.shiftKey && !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) ||
    ![
      "ArrowDown",
      "ArrowUp",
      "ArrowLeft",
      "ArrowRight",
      "Home",
      "End",
      "Enter",
      " ",
      "F4",
    ].includes(event.key)
  )
    return;
  event.preventDefault();
  event.stopPropagation();
  invalidateLocate();
  if (event.key === "ArrowDown") void selectIndex(currentIndex.value + 1, event);
  else if (event.key === "ArrowUp") void selectIndex(currentIndex.value - 1, event);
  else if (event.key === "Home") void selectIndex(0, event);
  else if (event.key === "End") void selectIndex(files.rows.length - 1, event);
  else if (event.key === "ArrowRight") {
    if (row.kind === "directory" && !row.expanded) void files.expand(row.path);
    else if ((files.rows[currentIndex.value + 1]?.depth ?? -1) > row.depth)
      void selectIndex(currentIndex.value + 1);
  } else if (event.key === "ArrowLeft") {
    if (row.kind === "directory" && row.expanded) files.collapse(row.path);
    else {
      let parent = currentIndex.value - 1;
      while (parent >= 0 && files.rows[parent]!.depth >= row.depth) --parent;
      if (parent >= 0) void selectIndex(parent);
    }
  } else if (!event.repeat) {
    if (event.key === " ") select(row);
    else if (event.key === "F4") void runAction("showDiff", row);
    else if (row.kind === "directory") void files.toggle(row.path);
    else void runAction("openFile", row);
  }
}
function clearDrop() {
  dropTarget.value = null;
  clearTimeout(expandTimer);
  expandTimer = undefined;
}
watch([activeFileDrag, () => operations.busy], clearDrop, { flush: "sync" });
function dragLeave(event: DragEvent) {
  const next = event.relatedTarget;
  // Moving between a row's icon, label and background is still one hover.
  if (
    next instanceof Element &&
    tree.value?.contains(next) &&
    next.closest("[data-path]")?.getAttribute("data-path") === dropTarget.value
  )
    return;
  clearDrop();
}
function dragStart(row: FileRow, event: DragEvent) {
  if (operations.busy || !workspace.folderPath) {
    event.preventDefault();
    return;
  }
  if (!selectedPathSet.value.has(row.path)) select(row);
  startFileDrag(event, {
    folder: workspace.folderPath,
    navigation: workspace.navigationToken(),
    applied: workspace.appliedOpenToken(),
    paths: selectedRows.value.map((item) => item.path),
  });
}
function dragOver(event: DragEvent, row?: FileRow) {
  if (!matchesFileDrag(event)) {
    clearDrop();
    return;
  }
  const source = currentFileDrag(
    workspace.folderPath,
    workspace.navigationToken(),
    workspace.appliedOpenToken(),
  );
  const directory =
    row?.kind === "directory" ? row.path : row ? row.path.split("/").slice(0, -1).join("/") : "";
  const copy = event.ctrlKey || event.altKey;
  if (operations.busy || !source || !validFileDrop(source.paths, directory, copy, source.folder)) {
    if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    clearDrop();
    return;
  }
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = copy ? "copy" : "move";
  if (dropTarget.value !== directory) {
    clearDrop();
    dropTarget.value = directory;
    if (row?.kind === "directory" && !row.expanded)
      expandTimer = setTimeout(() => {
        expandTimer = undefined;
        const current = visibleRow(directory);
        if (
          !disposed &&
          visible.value &&
          !operations.busy &&
          dropTarget.value === directory &&
          currentFileDrag(
            workspace.folderPath,
            workspace.navigationToken(),
            workspace.appliedOpenToken(),
          ) === source &&
          current?.kind === "directory" &&
          !current.expanded
        )
          void files.expand(directory);
      }, 650);
  }
}
function drop(event: DragEvent, row?: FileRow) {
  dragOver(event, row);
  if (!matchesFileDrag(event)) return;
  const directory = dropTarget.value;
  const source = currentFileDrag(
    workspace.folderPath,
    workspace.navigationToken(),
    workspace.appliedOpenToken(),
  );
  clearDrop();
  endFileDrag();
  if (directory !== null && source)
    void operations.run(event.ctrlKey || event.altKey ? "copy" : "move", source.paths, directory);
}
</script>

<template>
  <section class="flex h-full min-h-0 flex-col bg-sidebar" data-gitx-context="projectFiles">
    <header
      class="flex h-8 shrink-0 items-center justify-between gap-1 border-b px-2.5 text-xs font-medium"
      :class="dropTarget === '' ? 'ring-1 ring-inset ring-ring' : ''"
      @dragover.prevent="dragOver($event)"
      @drop.prevent="drop($event)"
    >
      <span class="min-w-0 truncate">{{ t("fileTree.project") }}</span>
      <div class="flex shrink-0 items-center gap-0.5">
        <button
          v-for="operation in ['createFile', 'createDirectory'] as const"
          :key="operation"
          type="button"
          class="rounded p-1 hover:bg-accent disabled:opacity-40"
          :disabled="!workspace.folderPath || operations.busy"
          :title="t(`fileOps.${operation}`)"
          :aria-label="t(`fileOps.${operation}`)"
          @click="operate(operation, projectOpen && files.selectedPath ? current : undefined)"
        >
          <component :is="operation === 'createFile' ? FilePlus : FolderPlus" class="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          class="rounded p-1 hover:bg-accent disabled:opacity-40"
          :title="t('fileOps.delete')"
          :aria-label="t('fileOps.delete')"
          :disabled="!workspace.folderPath || operations.busy || !selectedRows.length"
          @click="current && operate('delete', current)"
        >
          <Trash2 class="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          class="rounded p-1 hover:bg-accent disabled:opacity-40"
          :title="t('fileTree.locateCurrent')"
          :aria-label="t('fileTree.locateCurrent')"
          :disabled="!workspace.folderPath || !canLocateCurrent"
          @click="locateCurrentFile()"
        >
          <LoaderCircle v-if="locating" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <Crosshair v-else class="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          class="rounded p-1 hover:bg-accent disabled:opacity-40"
          :title="t('fileTree.refresh')"
          :aria-label="t('fileTree.refresh')"
          :disabled="!workspace.folderPath || files.loading"
          @click="refreshFiles()"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="files.loading ? 'animate-spin' : ''" />
        </button>
        <button v-if="workspace.folderPath" type="button" class="rounded p-1 text-muted-foreground hover:bg-accent"
          :title="t('fileTree.expandLoaded')" :aria-label="t('fileTree.expandLoaded')" @click="expandLoaded">
          <ChevronsUpDown class="size-3.5" aria-hidden="true" />
        </button>
        <button v-if="workspace.folderPath" type="button" class="rounded p-1 text-muted-foreground hover:bg-accent"
          :title="t('fileTree.collapseLoaded')" :aria-label="t('fileTree.collapseLoaded')" @click="collapseLoaded">
          <ChevronsDownUp class="size-3.5" aria-hidden="true" />
        </button>
      </div>
    </header>
    <EmptyState v-if="!workspace.folderPath" :title="t('empty.noFolder')" />
    <template v-else>
      <FileRootSelector v-if="workspace.roots?.length > 1" />
      <div
        v-if="operations.activityTitle"
        class="flex shrink-0 items-center gap-2 border-b px-3 py-1 text-xs text-muted-foreground"
        role="status"
      >
        <LoaderCircle class="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
        <span class="truncate" :title="operations.activityTitle">{{
          operations.activityTitle
        }}</span>
      </div>
      <label class="mx-2 my-1 flex shrink-0 items-center gap-1.5 rounded border border-input px-2 text-muted-foreground focus-within:border-ring">
        <Search class="size-3 shrink-0" aria-hidden="true" />
        <input
          v-model="files.filter"
          @input="projectOpen = true; invalidateLocate()"
          type="search"
          :aria-label="t('fileTree.filter')"
          :placeholder="t('fileTree.filter')"
          class="h-6 min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none"
        />
      </label>
      <button type="button" :aria-expanded="projectOpen" :aria-controls="projectTreeId" :title="workspace.folderPath"
        class="mx-1.5 flex h-6 shrink-0 items-center gap-1.5 rounded px-1.5 text-left text-xs hover:bg-hover-surface focus-visible:ring-1 focus-visible:ring-ring"
        :class="projectOpen ? 'bg-accent/55' : ''" @click="$event.detail < 2 && toggleProject()"
        @keydown.left.prevent="projectOpen && toggleProject()" @keydown.right.prevent="!projectOpen && toggleProject()">
        <component :is="projectOpen ? ChevronDown : ChevronRight" class="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
        <FolderGit2 class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span class="max-w-[55%] shrink-0 truncate font-semibold">{{ projectName }}</span>
        <span aria-hidden="true" class="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">{{ workspace.folderPath }}</span>
      </button>
      <div v-show="projectOpen" :id="projectTreeId" class="flex min-h-0 flex-1 flex-col">
        <ErrorState
          v-if="files.error && !files.rows.length"
          :title="t('fileTree.loadFailed')"
          :message="files.error"
        >
          <button
            type="button"
            class="rounded border px-3 py-1 text-xs hover:bg-accent"
            @click="files.loadRoot()"
          >
            {{ t("empty.retry") }}
          </button>
        </ErrorState>
        <div
          v-else-if="files.loading && !files.rows.length"
          class="flex items-center justify-center gap-2 p-6 text-xs text-muted-foreground"
          role="status"
        >
          <LoaderCircle class="h-4 w-4 animate-spin" />{{ t("common.loading") }}
        </div>
        <div
          v-else
          ref="tree"
          role="tree"
          aria-multiselectable="true"
          tabindex="0"
          :aria-label="t('fileTree.tree')"
          :aria-activedescendant="activeDescendant"
          class="flex min-h-0 flex-1 flex-col text-xs outline-none"
          @keydown="onKeydown"
          @focus.self="ensureSelectionVisible"
          @dragover="dragOver($event)"
          @drop.prevent="drop($event)"
          @dragleave="dragLeave"
        >
          <div
            v-if="files.error"
            class="flex items-center gap-2 px-2 py-1 text-destructive"
            role="alert"
          >
            <span class="min-w-0 flex-1 truncate" :title="files.error">{{ files.error }}</span>
            <button type="button" @click="files.loadRoot()">{{ t("empty.retry") }}</button>
          </div>
          <EmptyState
            v-if="!files.rows.length"
            :title="t(files.filter ? 'fileTree.noMatches' : 'fileTree.empty')"
          />
          <VirtualList
            v-else
            ref="list"
            :items="files.rows"
            :item-height="24"
            :overscan="16"
            :get-key="(row) => row.key"
            recycle-keys
            preserve-scroll-anchor
            @scroll="onTreeListScroll"
          >
            <template #default="{ item: row }">
              <div
                :id="rowId(row)"
                role="treeitem"
                :aria-label="row.name"
                :aria-level="row.depth + 1"
                :aria-selected="selectedPathSet.has(row.path)"
                :aria-expanded="row.kind === 'directory' ? row.expanded : undefined"
                :aria-busy="row.loading || undefined"
                :data-path="row.path"
                :data-kind="row.kind"
                :title="
                  row.error ??
                  (row.kind === 'directory' && folderChanges.get(row.path)
                    ? `${row.path} · ${t('fileTree.changedCount', { count: folderChanges.get(row.path) })}`
                    : row.path)
                "
                class="mx-1.5 flex h-6 cursor-default select-none items-center gap-1 rounded pr-2"
                :class="[
                  selectedPathSet.has(row.path)
                    ? 'bg-selection text-selection-foreground'
                    : 'hover:bg-hover-surface',
                  dropTarget === row.path ? 'ring-1 ring-inset ring-ring' : '',
                ]"
                :style="{ paddingLeft: `${18 + row.depth * 14}px` }"
                @click="click(row, $event)"
                @dblclick.left.exact="row.kind === 'file' && runAction('openFile', row)"
                @contextmenu="openMenu(row, $event)"
                :draggable="!operations.busy"
                @dragstart="dragStart(row, $event)"
                @dragend="
                  clearDrop();
                  endFileDrag();
                "
                @dragover.stop="dragOver($event, row)"
                @drop.stop.prevent="drop($event, row)"
              >
                <button
                  v-if="row.kind === 'directory'"
                  type="button"
                  tabindex="-1"
                  class="flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground"
                  :aria-label="
                    t(row.expanded ? 'pathTree.collapse' : 'pathTree.expand', { name: row.name })
                  "
                  @mousedown.prevent
                  @click.stop="click(row, $event, true)"
                  @dblclick.stop
                >
                  <LoaderCircle v-if="row.loading" class="h-3 w-3 animate-spin motion-reduce:animate-none" />
                  <ChevronDown v-else-if="row.expanded" class="h-3 w-3" />
                  <ChevronRight v-else class="h-3 w-3" />
                </button>
                <span v-else class="w-4 shrink-0" />
                <span
                  v-if="workspace.roots?.length > 1 && owner(row)"
                  class="max-w-20 truncate rounded border px-1 text-[10px] text-muted-foreground"
                  :title="owner(row)?.worktreeRoot"
                  >{{ owner(row)?.displayName }}</span
                >
                <FileTypeIcon
                  :name="row.name"
                  :kind="row.kind === 'directory' ? 'folder' : 'file'"
                  :expanded="row.expanded"
                  project-tree
                  :changed="row.kind === 'directory' && !!folderChanges.get(row.path)"
                />
                <span
                  class="min-w-0 flex-1 truncate"
                  :class="change(row) ? statusClass(change(row)!.kind) : 'text-foreground'"
                  >{{ row.name }}</span
                >
                <span v-if="row.kind === 'directory' && folderChanges.get(row.path)"
                  class="shrink-0 rounded bg-accent px-1 text-[10px] text-muted-foreground"
                  :aria-label="t('fileTree.changedCount', { count: folderChanges.get(row.path) })">
                  {{ folderChanges.get(row.path) }}
                </span>
                <span
                  v-if="change(row)"
                  class="shrink-0 font-mono text-[10px]"
                  :class="statusClass(change(row)!.kind)"
                  data-file-status
                  >{{ projectFileStatusLabel(change(row)!) }}</span
                >
                <button
                  v-if="row.error"
                  type="button"
                  class="shrink-0 text-destructive underline"
                  :aria-label="t('fileTree.retryDirectory', { name: row.name })"
                  @click.stop="files.expand(row.path)"
                  @dblclick.stop
                >
                  {{ t("empty.retry") }}
                </button>
              </div>
            </template>
          </VirtualList>
        </div>
      </div>
    </template>
    <ContextMenuSurface
      :open="!!menu"
      :anchor-x="menu?.x ?? 0"
      :anchor-y="menu?.y ?? 0"
      :label="t('fileTree.tree')"
      :estimated-height="270"
      @close="closeMenu"
    >
      <template v-if="menu">
        <button
          v-for="operation in [
            'createFile',
            'createDirectory',
            'rename',
            'copy',
            'move',
            'delete',
          ] as const"
          :key="operation"
          type="button"
          role="menuitem"
          class="block w-full rounded px-2 py-1 text-left text-xs hover:bg-accent disabled:opacity-40"
          :disabled="operations.busy || (operation === 'rename' && selectedRows.length !== 1)"
          @click="operate(operation, menu.row)"
        >
          {{ t(`fileOps.${operation}`) }}
        </button>
        <div role="separator" class="my-1 border-t" />
        <template v-if="menu.row.kind === 'file'">
          <button
            type="button"
            role="menuitem"
            class="block w-full rounded px-2 py-1 text-left text-xs hover:bg-accent"
            @click="menuAction('openFile')"
          >
            {{ t("commitTw.openFile") }}
          </button>
          <button
            type="button"
            role="menuitem"
            class="block w-full rounded px-2 py-1 text-left text-xs hover:bg-accent"
            :disabled="selectedRows.length !== 1 || !projectFileDiffSection(change(menu.row))"
            @click="menuAction('showDiff')"
          >
            {{ t("commitTw.showDiff") }}
          </button>
          <button
            type="button"
            role="menuitem"
            class="block w-full rounded px-2 py-1 text-left text-xs hover:bg-accent"
            :disabled="selectedRows.length !== 1 || !canHistory(menu.row)"
            @click="menuAction('showHistory')"
          >
            {{ t("commitTw.showHistory") }}
          </button>
          <div role="separator" class="my-1 border-t" />
        </template>
        <button
          v-for="action in [
            'openExplorer',
            'openTerminal',
            'copyPath',
            'copyRelativePath',
          ] as const"
          :key="action"
          type="button"
          role="menuitem"
          class="block w-full rounded px-2 py-1 text-left text-xs hover:bg-accent"
          @click="menuAction(action)"
        >
          {{ t(`commitTw.${action}`) }}
        </button>
      </template>
    </ContextMenuSurface>
  </section>
</template>
