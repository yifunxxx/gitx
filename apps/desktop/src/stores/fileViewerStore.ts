import { defineStore } from "pinia";
import { owningRepository } from "@/features/file-tree/fileRepository";
import { onScopeDispose, reactive, ref, watch } from "vue";
import { getBackend } from "@/lib/backend";
import type { DiffHunk, FsMutation, FsOperation } from "@/lib/backend";
import { useWorkspaceStore } from "./workspaceStore";
import { useLayoutStore } from "./layoutStore";
import { useChangesStore } from "./changesStore";
import { formatErrorMessage } from "@/lib/errors";
import { toast } from "@/composables/useToast";
import { i18n } from "@/i18n";
import { relativeToRoot } from "@/lib/projectFilePath";
import { workspacePathKey } from "@/lib/workspacePath";
import type { FileEditorSnapshot } from "@/features/file/fileEditorState";
import type { SourceSnapshot } from "@/components/common/preservedText";
import { FileDocument } from "@/features/file/fileDocument";

export type FileViewerTab = {
  id: string;
  path: string;
  /** Present for files outside the active Git repository. */
  folderPath?: string;
  source?: "index";
  /** An inline comparison owns this buffer until the user opens it as a file. */
  comparisonOnly?: boolean;
  stagedVersion?: string;
  stagedSaveError?: string;
  title: string;
  text: string;
  /** Text as loaded from disk / last successful save. */
  baseline: string;
  hunks: DiffHunk[];
  loading: boolean;
  loadError?: string | null;
  saving: boolean;
  fileOperationPending?: boolean;
  restorePending?: boolean;
  deletedOnDisk?: boolean;
  reveal?: { line: number; column: number };
  editable: boolean;
  dirty: boolean;
  /** Bumped when a load finishes so the editor remounts once, not on each save. */
  loadGeneration: number;
  /** A checked rollback replaced disk content without rebuilding the editor. */
  diskRevision?: number;
};

type SavedGutterRequest = {
  repoPath: string;
  repoId: string;
  path: string;
  content: string;
  navigation: number;
};
type SavedGutterQueue = {
  running: boolean;
  latest: SavedGutterRequest | null;
  pending: SavedGutterRequest | null;
};

export const useFileViewerStore = defineStore("fileViewer", () => {
  const tabs = ref<FileViewerTab[]>([]);
  const activeId = ref<string | null>(null);
  const fileMutationPending = ref(false);
  const workspace = useWorkspaceStore();
  const gutterQueues = new WeakMap<FileViewerTab, SavedGutterQueue>();
  const documents = new WeakMap<FileViewerTab, FileDocument>();
  const comparisonOwners = new WeakMap<FileViewerTab, number>();
  let editorSnapshots = new WeakMap<FileViewerTab, FileEditorSnapshot>();
  let disposed = false;
  function cacheEditorSnapshot(tab: FileViewerTab, snapshot: FileEditorSnapshot) {
    if (
      disposed ||
      !tabs.value.includes(tab) ||
      tab.loading ||
      tab.loadGeneration !== snapshot.generation ||
      tab.editable !== snapshot.editable ||
      !documents.get(tab)?.matches(snapshot.source)
    )
      return;
    editorSnapshots.set(tab, snapshot);
  }
  function takeEditorSnapshot(tab: FileViewerTab) {
    const snapshot = editorSnapshots.get(tab);
    editorSnapshots.delete(tab);
    return !disposed &&
      snapshot &&
      snapshot.generation === tab.loadGeneration &&
      snapshot.editable === tab.editable &&
      documents.get(tab)?.matches(snapshot.source)
      ? snapshot
      : undefined;
  }
  function invalidateGutters(tab: FileViewerTab) {
    const queue = gutterQueues.get(tab);
    if (queue) queue.latest = queue.pending = null;
  }
  onScopeDispose(() => {
    disposed = true;
    editorSnapshots = new WeakMap();
    tabs.value.forEach(invalidateGutters);
  });
  watch(
    () => [workspace.repoPath, workspace.folderPath, workspace.appliedOpenToken?.()],
    () => {
      editorSnapshots = new WeakMap();
      tabs.value.forEach(invalidateGutters);
      tabs.value = [];
      activeId.value = null;
    },
    { flush: "sync" },
  );

  async function refreshSavedGutters(tab: FileViewerTab, request: SavedGutterRequest) {
    let queue = gutterQueues.get(tab);
    if (!queue) {
      queue = { running: false, latest: null, pending: null };
      gutterQueues.set(tab, queue);
    }
    queue.latest = queue.pending = request;
    if (queue.running) return;
    queue.running = true;
    try {
      // At most one auxiliary read per tab, with only the latest save queued.
      while (queue.pending) {
        const snapshot = queue.pending;
        queue.pending = null;
        const current = () =>
          !disposed &&
          queue.latest === snapshot &&
          tabs.value.includes(tab) &&
          workspace.repoPath === snapshot.repoPath &&
          workspace.navigationToken() === snapshot.navigation &&
          tab.path === snapshot.path &&
          !tab.folderPath &&
          !tab.saving &&
          tab.text === snapshot.content &&
          tab.baseline === snapshot.content;
        if (!current()) continue;
        try {
          const diff = await getBackend().diffFile({
            repoId: snapshot.repoId,
            path: snapshot.repoPath,
            filePath: snapshot.path,
            left: "head",
            right: "worktree",
          });
          if (current()) tab.hunks = diff.rightText === snapshot.content ? diff.hunks : [];
        } catch {
          // Optional line marks cannot turn a successful disk write into failure.
          if (current()) tab.hunks = [];
        }
      }
    } finally {
      queue.running = false;
      queue.latest = null;
    }
  }

  async function open(
    filePath: string,
    source?: { folderPath: string | null; line?: number; column?: number; index?: boolean },
  ) {
    await openDocument(filePath, source);
  }

  async function openDocument(
    filePath: string,
    source?: { folderPath: string | null; line?: number; column?: number; index?: boolean; comparison?: boolean },
  ) {
    if (disposed || fileMutationPending.value) return;
    const workspace = useWorkspaceStore();
    const layout = useLayoutStore();
    const sourceRoot = source?.folderPath ?? workspace.repoPath;
    if (!sourceRoot) return;
    const sourceFilePath = filePath;
    const owner = owningRepository(sourceRoot, filePath, workspace.roots ?? []);
    const repoRelative =
      workspace.isRepo &&
      workspace.repoPath &&
      workspace.repoId &&
      (!owner || owner.id === workspace.repoId)
        ? relativeToRoot(sourceRoot, filePath, workspace.repoPath)
        : null;
    const folderPath = repoRelative === null ? sourceRoot : undefined;
    filePath = repoRelative ?? filePath;
    const navigation = workspace.navigationToken();

    const index = source?.index ? "index" : undefined;
    if (index && (folderPath || !workspace.isRepo || !workspace.repoId)) return;
    const comparison = source?.comparison === true;
    const existing = tabs.value.find((t) => t.path === filePath && t.folderPath === folderPath && t.source === index);
    if (existing) {
      if (comparison) return existing;
      existing.comparisonOnly = false;
      if (source?.line) existing.reveal = { line: source.line, column: source.column ?? 1 };
      activeId.value = existing.id;
      layout.activeEditorKind = "file";
      return existing;
    }

    const pathId = index ? `staged:${filePath}` : folderPath
      ? `file:${JSON.stringify([folderPath, filePath])}`
      : `file:${filePath}`;
    const id = tabs.value.some((tab) => tab.id === pathId)
      ? `${pathId}:${crypto.randomUUID()}`
      : pathId;
    const document = new FileDocument();
    const tab = reactive<FileViewerTab>({
      id,
      path: filePath,
      folderPath,
      ...(index ? { source: index } : {}),
      comparisonOnly: comparison,
      title: index
        ? i18n.global.t("editor.stagedTitle", { file: filePath.split("/").pop() ?? filePath })
        : filePath.split("/").pop() ?? filePath,
      get text() { return document.text; },
      set text(value: string) { document.text = value; },
      get baseline() { return document.baseline; },
      set baseline(value: string) { document.baseline = value; },
      hunks: [],
      loading: true,
      loadError: null,
      saving: false,
      editable: true,
      dirty: false,
      loadGeneration: 0,
      reveal: source?.line ? { line: source.line, column: source.column ?? 1 } : undefined,
    });
    documents.set(tab, document);
    tabs.value.push(tab);
    if (comparison) {
      void loadContent(tab, sourceRoot, sourceFilePath, navigation);
    } else {
      activeId.value = id;
      layout.activeEditorKind = "file";
      await loadContent(tab, sourceRoot, sourceFilePath, navigation);
    }
    return tab;
  }

  async function attachComparison(path: string, index: boolean) {
    const tab = await openDocument(path, { folderPath: null, index, comparison: true });
    if (!tab || !tabs.value.includes(tab)) return;
    comparisonOwners.set(tab, (comparisonOwners.get(tab) ?? 0) + 1);
    let released = false;
    return { tab, release() {
      if (released) return;
      released = true;
      const remaining = (comparisonOwners.get(tab) ?? 1) - 1;
      comparisonOwners.set(tab, remaining);
      if (remaining || !tab.comparisonOnly || !tabs.value.includes(tab)) return;
      // A draft survives navigation and is reachable through the regular tabs.
      if (tab.dirty || tab.saving) tab.comparisonOnly = false;
      else closeTab(tab.id);
    } };
  }

  function openStaged(path: string) {
    return open(path, { folderPath: null, index: true });
  }

  async function loadContent(
    tab: FileViewerTab,
    sourceRoot: string,
    sourceFilePath: string,
    navigation: number,
  ) {
    const filePath = tab.path;
    const folderPath = tab.folderPath;
    const repoPath = workspace.repoPath;
    const repoId = workspace.repoId;
    tab.loading = true;
    tab.stagedSaveError = undefined;
    invalidateGutters(tab);
    editorSnapshots.delete(tab);
    const current = () =>
      !disposed &&
      tabs.value.includes(tab) &&
      tab.path === filePath &&
      tab.folderPath === folderPath &&
      workspace.repoPath === repoPath &&
      workspace.navigationToken() === navigation;
    try {
      const backend = getBackend();
      // Every editing entry point needs strict, complete disk text. A diff can
      // omit large/binary contents or decode invalid UTF-8 for display only.
      const staged = tab.source === "index"
        ? await backend.stagedTextRead({ path: sourceRoot, filePath: sourceFilePath })
        : null;
      const text = staged?.text ?? await backend.fsReadFile({
        folderPath: sourceRoot,
        filePath: sourceFilePath,
      });
      if (!current()) return;
      tab.stagedVersion = staged?.version;
      tab.text = text;
      tab.baseline = text;
      tab.loadError = null;
      tab.dirty = false;
      tab.editable = true;
      // Complete disk text is ready to edit. Optional Git marks share the save
      // queue so a slow initial read cannot block opening or overwrite a draft.
      if (!tab.source && !folderPath && text.length <= 5 * 1024 * 1024)
        void refreshSavedGutters(tab, {
          repoPath: repoPath!,
          repoId: repoId!,
          path: filePath,
          content: text,
          navigation,
        });
    } catch (e) {
      if (!current()) return;
      if (tab.source === "index" && tab.stagedVersion) {
        // A failed refresh must not discard a draft or change its save token.
        tab.stagedSaveError = formatErrorMessage(e);
        return;
      }
      tab.loadError = formatErrorMessage(e);
      tab.text = "";
      tab.baseline = "";
      tab.dirty = false;
      tab.editable = false;
    } finally {
      if (current()) {
        tab.loading = false;
        tab.loadGeneration += 1;
      }
    }
  }

  async function reloadComparison(id: string) {
    const tab = tabs.value.find(entry => entry.id === id);
    if (!tab || tab.dirty || tab.loading || tab.saving || tab.fileOperationPending || tab.folderPath || !workspace.repoPath) return;
    await loadContent(tab, workspace.repoPath, tab.path, workspace.navigationToken());
  }

  async function reloadStaged(id: string, confirmedDraft?: string) {
    const tab = tabs.value.find((entry) => entry.id === id && entry.source === "index");
    if (!tab || tab.loading || tab.saving || !workspace.repoPath || (tab.dirty && tab.text !== confirmedDraft)) return;
    await loadContent(tab, workspace.repoPath, tab.path, workspace.navigationToken());
  }

  async function retryLoad(id: string) {
    const tab = tabs.value.find((tab) => tab.id === id);
    if (
      disposed ||
      !tab?.loadError ||
      tab.loading ||
      tab.saving ||
      tab.dirty ||
      fileMutationPending.value ||
      tab.fileOperationPending ||
      tab.restorePending
    )
      return;
    const root = tab.folderPath ?? workspace.repoPath;
    if (!root) return;
    await loadContent(tab, root, tab.path, workspace.navigationToken());
  }

  function setDocument(id: string, text: string) {
    const tab = tabs.value.find((t) => t.id === id);
    if (!tab || !tab.editable || tab.loading || tab.restorePending) return;
    if (tab.text === text) return;
    editorSnapshots.delete(tab);
    tab.text = text;
    tab.dirty = text !== tab.baseline;
  }

  function setEditorDocument(id: string, source: SourceSnapshot, attach = false) {
    const tab = tabs.value.find((t) => t.id === id);
    if (!tab || tab.loading || (!attach && (!tab.editable || tab.restorePending))) return;
    const document = documents.get(tab);
    if (!document) return;
    if (attach) document.attach(source);
    else {
      editorSnapshots.delete(tab);
      document.update(source);
    }
    tab.dirty = document.dirty;
  }

  async function save(id?: string | null) {
    const workspace = useWorkspaceStore();
    const targetId = id ?? activeId.value;
    const tab = tabs.value.find((t) => t.id === targetId);
    if (!tab || (!tab.folderPath && (!workspace.repoPath || !workspace.repoId))) return false;
    if (
      !tab.editable ||
      tab.loading ||
      tab.saving ||
      fileMutationPending.value ||
      tab.fileOperationPending ||
      tab.deletedOnDisk
    )
      return false;
    if (!tab.dirty) return true;

    const repoPath = workspace.repoPath;
    const repoId = workspace.repoId;
    const path = tab.path;
    const document = documents.get(tab);
    const savedDocument = document?.capture();
    const content = tab.text;
    const navigation = workspace.navigationToken();
    invalidateGutters(tab);
    const staged = tab.source === "index";
    tab.saving = true;
    tab.stagedSaveError = undefined;
    try {
      const backend = getBackend();
      if (staged) {
        if (!tab.stagedVersion) return false;
        const version = await backend.stagedTextSave({ path: repoPath!, filePath: path, version: tab.stagedVersion, text: content });
        tab.stagedVersion = version;
      } else if (tab.folderPath)
        await backend.fsWriteFile({ folderPath: tab.folderPath, filePath: path, content });
      else
        await backend.fileWriteWorktree({
          repoId: repoId!,
          path: repoPath!,
          filePath: path,
          content,
        });
      if (
        !tabs.value.includes(tab) ||
        workspace.repoPath !== repoPath ||
        workspace.navigationToken() !== navigation
      ) {
        return false;
      }
      if (document && savedDocument !== undefined) {
        document.savedAs(savedDocument);
        tab.dirty = document.dirty;
      } else {
        tab.baseline = content;
        tab.dirty = tab.text !== tab.baseline;
      }
      if (!tab.dirty) tab.hunks = [];
      if (
        workspace.isRepo &&
        workspace.repoPath === repoPath &&
        workspace.navigationToken() === navigation
      ) {
        void useChangesStore().refresh();
      }
    } catch (e) {
      if (!tabs.value.includes(tab) || workspace.navigationToken() !== navigation) return false;
      if (staged) tab.stagedSaveError = formatErrorMessage(e);
      else toast({
        title: i18n.global.t("editor.saveFailed"),
        description: formatErrorMessage(e),
      });
      return false;
    } finally {
      if (tabs.value.includes(tab)) tab.saving = false;
    }
    if (!staged && !tab.folderPath && content.length <= 5 * 1024 * 1024)
      void refreshSavedGutters(tab, {
        repoPath: repoPath!,
        repoId: repoId!,
        path,
        content,
        navigation,
      });
    return true;
  }

  async function saveActive() {
    return save(activeId.value);
  }

  async function reloadAfterRollback(tab: FileViewerTab, root: string, path: string) {
    const navigation = workspace.navigationToken();
    const current = () => !disposed && tabs.value.includes(tab) && tab.path === path &&
      (tab.folderPath ?? workspace.repoPath) === root && workspace.navigationToken() === navigation;
    if (!current()) return;
    invalidateGutters(tab);
    editorSnapshots.delete(tab);
    try {
      const text = await getBackend().fsReadFile({ folderPath: root, filePath: path });
      if (!current()) return;
      tab.text = text;
      tab.baseline = text;
      tab.dirty = false;
      tab.hunks = [];
      tab.loadError = null;
      tab.editable = true;
      tab.diskRevision = (tab.diskRevision ?? 0) + 1;
      if (!tab.folderPath && workspace.repoId)
        void refreshSavedGutters(tab, { repoPath: root, repoId: workspace.repoId, path, content: text, navigation });
    } catch (error) {
      if (current()) {
        // Never allow the previous buffer to overwrite a successful rollback.
        tab.loadError = formatErrorMessage(error);
        tab.editable = false;
        tab.hunks = [];
      }
      throw error;
    }
  }

  function affectedByFiles(folder: string, paths: string[]) {
    return tabs.value.filter((tab) => {
      if (tab.source) return false;
      const root = tab.folderPath ?? workspace.repoPath;
      const relative = root ? relativeToRoot(root, tab.path, folder) : null;
      return relative !== null && paths.some((path) => withinFilePath(folder, relative, path));
    });
  }

  function withinFilePath(folder: string, path: string, parent: string) {
    const key = workspacePathKey(`${folder}/${path}`);
    const parentKey = workspacePathKey(`${folder}/${parent}`);
    return key === parentKey || key.startsWith(`${parentKey}/`);
  }

  function applyFileMutation(
    folder: string,
    operation: FsOperation,
    completed: FsMutation[],
    confirmedDeletes?: ReadonlyMap<FileViewerTab, string>,
  ) {
    if (operation === "delete") {
      for (const tab of affectedByFiles(
        folder,
        completed.map((item) => item.path),
      )) {
        // Only successful deletions can consume confirmed drafts. Edits made
        // during confirmation/recycling and replacement tab instances survive.
        if (tab.dirty && confirmedDeletes?.get(tab) !== tab.text) tab.deletedOnDisk = true;
        else closeTab(tab.id);
      }
      return;
    }
    if (operation !== "rename" && operation !== "move") return;
    for (const tab of tabs.value) {
      if (tab.source) continue;
      const root = tab.folderPath ?? workspace.repoPath;
      const relative = root ? relativeToRoot(root, tab.path, folder) : null;
      if (relative === null) continue;
      const item = completed.find((item) => withinFilePath(folder, relative, item.path));
      if (!item?.destination) continue;
      invalidateGutters(tab);
      const nextPath = item.destination + relative.slice(item.path.length);
      const owner = owningRepository(folder, nextPath, workspace.roots ?? []);
      const repoRelative =
        workspace.isRepo && workspace.repoPath && (!owner || owner.id === workspace.repoId)
          ? relativeToRoot(folder, nextPath, workspace.repoPath)
          : null;
      tab.folderPath = repoRelative === null ? folder : undefined;
      tab.path = repoRelative ?? nextPath;
      tab.title = tab.path.split("/").at(-1)!;
      // The editor instance owns selection and undo history. Its identity must
      // survive a path change; open() resolves tabs by current path instead.
      tab.hunks = [];
    }
  }

  function closeTab(id: string) {
    const idx = tabs.value.findIndex((t) => t.id === id);
    if (idx < 0) return;
    editorSnapshots.delete(tabs.value[idx]!);
    invalidateGutters(tabs.value[idx]!);
    tabs.value.splice(idx, 1);
    if (activeId.value === id) {
      activeId.value = tabs.value.slice(idx).find(t => !t.comparisonOnly)?.id
        ?? tabs.value.slice(0, idx).reverse().find(t => !t.comparisonOnly)?.id ?? null;
      if (!activeId.value && useLayoutStore().activeEditorKind === "file") {
        useLayoutStore().activeEditorKind = "welcome";
      }
    }
  }

  return {
    tabs,
    activeId,
    fileMutationPending,
    open,
    retryLoad,
    openStaged,
    attachComparison,
    reloadComparison,
    reloadStaged,
    setDocument,
    setEditorDocument,
    save,
    saveActive,
    reloadAfterRollback,
    closeTab,
    affectedByFiles,
    applyFileMutation,
    cacheEditorSnapshot,
    takeEditorSnapshot,
  };
});
