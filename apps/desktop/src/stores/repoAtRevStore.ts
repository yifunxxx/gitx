import { defineStore } from "pinia";
import { computed, reactive, ref } from "vue";
import { getBackend } from "@/lib/backend";
import type { BlobContent, TreeEntry } from "@/lib/backend";
import { useWorkspaceStore } from "./workspaceStore";
import { useLayoutStore } from "./layoutStore";
import { formatErrorMessage } from "@/lib/errors";
import { useRepositoryAction } from "@/composables/useRepositoryAction";
import { useDiffStore } from "./diffStore";
import { useHistoryStore } from "./historyStore";
import { useChangesStore } from "./changesStore";
import { confirmDialog } from "@/composables/useConfirm";
import { toast } from "@/composables/useToast";
import { i18n } from "@/i18n";
import { beginWorktreeRestore } from "./worktreeRestoreEditors";
import { useJobsStore } from "./jobsStore";
import { revisionLabel } from "@/lib/revisionLabel";

export type RepoAtRevTab = {
  id: string;
  rev: string;
  snapshotRev: string | null;
  title: string;
  dir: string;
  entries: TreeEntry[];
  selectedPath: string | null;
  blob: BlobContent | null;
  loading: boolean;
  error: string | null;
  blobLoading: boolean;
  blobError: string | null;
  restoreError: string | null;
};

export const useRepoAtRevStore = defineStore("repoAtRev", () => {
  const tabs = ref<RepoAtRevTab[]>([]);
  const activeId = ref<string | null>(null);
  const capture = useRepositoryAction(() => {
    tabs.value = [];
    activeId.value = null;
  });
  const requests = new WeakMap<RepoAtRevTab, { directory: number; blob: number }>();
  const pendingWrites = reactive(new Set<string>());
  const workspace = useWorkspaceStore();
  const busy = computed(() => !!workspace.repoPath && pendingWrites.has(workspace.repoPath));
  function live(tab: RepoAtRevTab) {
    return tabs.value.includes(tab) && capture().current();
  }
  function stateFor(tab: RepoAtRevTab) {
    let state = requests.get(tab);
    if (!state) {
      state = { directory: 0, blob: 0 };
      requests.set(tab, state);
    }
    return state;
  }
  function selectedEntry(tab: RepoAtRevTab) {
    if (!live(tab) || tab.loading || !tab.snapshotRev) return;
    return tab.entries.find((e) => e.path === tab.selectedPath && e.kind === "blob");
  }

  async function open(rev: string) {
    if (!capture().current()) return;
    const id = `repo-at:${rev}`;
    let tab = tabs.value.find((t) => t.id === id);
    const existing = !!tab;
    if (!tab) {
      tab = {
        id,
        rev,
        snapshotRev: null,
        get title() {
          return String(
            i18n.global.t("history.repositoryTabTitle", { rev: revisionLabel(this.rev) }),
          );
        },
        dir: "",
        entries: [],
        selectedPath: null,
        blob: null,
        loading: false,
        error: null,
        blobLoading: false,
        blobError: null,
        restoreError: null,
      };
      tabs.value = [...tabs.value, tab];
    }
    tab = tabs.value.find((t) => t.id === id)!;
    activeId.value = id;
    useLayoutStore().activeEditorKind = "repoAtRev";
    if (!existing) await loadDir(tab, "");
  }

  async function loadDir(tab: RepoAtRevTab, dir: string) {
    const source = capture();
    if (!source.current() || !source.path || !live(tab)) return;
    if (tab.loading && tab.dir === dir) return;
    const state = stateFor(tab);
    const generation = ++state.directory;
    ++state.blob;
    const current = () => source.current() && live(tab) && generation === state.directory;
    tab.loading = true;
    tab.error = null;
    tab.dir = dir;
    tab.entries = [];
    tab.selectedPath = null;
    tab.blob = null;
    tab.blobLoading = false;
    tab.blobError = null;
    tab.restoreError = null;
    try {
      const entries = await useJobsStore().run(
        String(i18n.global.t("history.readingDirectory", { dir: dir || "/", rev: tab.rev })),
        source.path,
        async () => {
          // Resolve before listing, and retain the result even if that listing fails.
          // Navigation and retries must use the same version as the displayed snapshot.
          const rev =
            tab.snapshotRev ??
            (await getBackend().revisionResolve({ path: source.path, rev: tab.rev }));
          if (!current()) return [];
          tab.snapshotRev = rev;
          return getBackend().treeList({
            path: source.path,
            rev,
            dir,
          });
        },
      );
      if (current()) tab.entries = entries;
    } catch (e) {
      if (current()) tab.error = formatErrorMessage(e);
    } finally {
      if (current()) tab.loading = false;
    }
  }

  async function refresh(tab: RepoAtRevTab) {
    if (!live(tab) || tab.loading) return;
    tab.snapshotRev = null;
    await loadDir(tab, tab.dir);
  }

  async function openEntry(tab: RepoAtRevTab, entry: TreeEntry) {
    const source = capture();
    const rev = tab.snapshotRev;
    if (!source.current() || !source.path || !live(tab) || tab.loading || !rev) return;
    // Reject queued events from a directory that has already been replaced.
    if (!tab.entries.includes(entry)) return;
    if (entry.kind === "tree") {
      await loadDir(tab, entry.path);
      return;
    }
    if (entry.kind !== "blob") return;
    if (tab.selectedPath === entry.path && (tab.blobLoading || tab.blob)) return;
    const state = stateFor(tab);
    const generation = ++state.blob;
    const current = () => source.current() && live(tab) && generation === state.blob;
    tab.selectedPath = entry.path;
    tab.blob = null;
    tab.blobLoading = true;
    tab.blobError = null;
    tab.restoreError = null;
    try {
      const blob = await useJobsStore().run(
        String(i18n.global.t("history.readingFile", { file: entry.path, rev })),
        source.path,
        () =>
          getBackend().blobRead({
            path: source.path,
            rev,
            filePath: entry.path,
          }),
      );
      if (current()) tab.blob = blob;
    } catch (e) {
      if (current()) tab.blobError = formatErrorMessage(e);
    } finally {
      if (current()) tab.blobLoading = false;
    }
  }

  async function retryBlob(tab: RepoAtRevTab) {
    const entry = selectedEntry(tab);
    if (entry) await openEntry(tab, entry);
  }

  async function compareLocal(tab: RepoAtRevTab) {
    const entry = selectedEntry(tab);
    if (entry && tab.snapshotRev)
      await useDiffStore().openRevDiff(entry.path, tab.snapshotRev, "WORKTREE");
  }

  async function showHistory(tab: RepoAtRevTab) {
    const entry = selectedEntry(tab);
    if (entry) await useHistoryStore().openFileHistory(entry.path);
  }

  async function restoreFile(tab: RepoAtRevTab) {
    const source = capture();
    const entry = selectedEntry(tab);
    if (!entry || !source.path || !source.repoId || !source.current() || busy.value) return false;
    const filePath = entry.path;
    const rev = tab.snapshotRev;
    if (!rev) return false;
    const state = stateFor(tab);
    const generation = state.blob;
    const current = () => source.current() && live(tab) && generation === state.blob;
    pendingWrites.add(source.path);
    tab.restoreError = null;
    try {
      const confirmed = await confirmDialog({
        title: i18n.global.t("history.restore"),
        message: i18n.global.t("history.restoreConfirm", { file: filePath, rev }),
        confirmLabel: i18n.global.t("history.restore"),
        destructive: true,
      });
      if (
        !confirmed ||
        !current() ||
        activeId.value !== tab.id ||
        useLayoutStore().activeEditorKind !== "repoAtRev"
      )
        return false;
      const editors = beginWorktreeRestore(source.path, [filePath]);
      try {
        await getBackend().checkoutPathFromRev({
          repoId: source.repoId,
          path: source.path,
          rev,
          filePath,
        });
        editors.restored(filePath);
      } finally {
        editors.release();
      }
    } catch (e) {
      if (current()) tab.restoreError = formatErrorMessage(e);
      return false;
    } finally {
      pendingWrites.delete(source.path);
    }
    if (source.current()) {
      toast({ title: i18n.global.t("history.restored"), description: filePath });
      try {
        const changes = useChangesStore();
        await changes.refresh();
        if (source.current() && changes.error) throw new Error(changes.error);
      } catch (e) {
        if (source.current())
          toast({
            title: i18n.global.t("history.restoreRefreshFailed"),
            description: formatErrorMessage(e),
            persistent: true,
          });
      }
    }
    return true;
  }

  async function goUp(tab: RepoAtRevTab) {
    if (!live(tab) || !tab.dir) return;
    const parts = tab.dir.replace(/\/$/, "").split("/");
    parts.pop();
    await loadDir(tab, parts.join("/"));
  }

  function closeTab(id: string) {
    tabs.value = tabs.value.filter((t) => t.id !== id);
    if (activeId.value === id) {
      activeId.value = tabs.value[tabs.value.length - 1]?.id ?? null;
    }
  }

  return {
    tabs,
    activeId,
    busy,
    open,
    loadDir,
    refresh,
    openEntry,
    retryBlob,
    compareLocal,
    showHistory,
    restoreFile,
    goUp,
    closeTab,
  };
});
