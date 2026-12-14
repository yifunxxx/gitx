import { defineStore } from "pinia";
import { onScopeDispose, ref } from "vue";
import { getBackend } from "@/lib/backend";
import type { ChangedFile, CombinedDiffResult, LogCommit } from "@/lib/backend";
import { useWorkspaceStore } from "./workspaceStore";
import { useLayoutStore } from "./layoutStore";
import { useDiffStore } from "./diffStore";
import { formatErrorMessage } from "@/lib/errors";
import { useRepositoryAction } from "@/composables/useRepositoryAction";
import { i18n } from "@/i18n";
import { revisionLabel } from "@/lib/revisionLabel";
import { cancellableWait } from "@/lib/cancellableWait";

export type CompareTab = {
  id: string;
  title: string;
  left: string;
  right: string;
  mode: "commits" | "refs" | "local";
  files: ChangedFile[];
  leftOnly: LogCommit[];
  rightOnly: LogCommit[];
  fileListState: "loading" | "ready" | "failed";
  readonly loading: boolean;
  combinedLoading: boolean;
  error: string | null;
  combined: CombinedDiffResult | null;
};

function comparisonTitle(tab: Pick<CompareTab, "left" | "right">) {
  const label = (rev: string) =>
    rev === "WORKTREE" ? String(i18n.global.t("diff.sideLocal")) : revisionLabel(rev);
  return String(
    i18n.global.t("history.comparisonTabTitle", {
      left: label(tab.left),
      right: label(tab.right),
    }),
  );
}

export const useCompareStore = defineStore("compare", () => {
  const tabs = ref<CompareTab[]>([]);
  const activeId = ref<string | null>(null);
  const requests = new WeakMap<
    CompareTab,
    {
      load: number;
      combined: number;
      pending?: Promise<CompareTab | undefined>;
      cancel?: () => void;
    }
  >();
  function cancelAllReads() {
    for (const tab of tabs.value) requests.get(tab)?.cancel?.();
  }
  onScopeDispose(cancelAllReads);
  const capture = useRepositoryAction(() => {
    cancelAllReads();
    tabs.value = [];
    activeId.value = null;
  });
  // A preview can only start after its file list is ready. Both phases share
  // one cancellation slot per tab, never one per caller of a shared load.
  async function waitForRead<T>(tab: CompareTab, current: () => boolean, operation: Promise<T>) {
    const state = requests.get(tab)!;
    const wait = cancellableWait(operation);
    if (current()) state.cancel = wait.cancel;
    else wait.cancel();
    try {
      return await wait.result;
    } finally {
      if (state.cancel === wait.cancel) delete state.cancel;
    }
  }
  function live(tab: CompareTab) {
    return tabs.value.includes(tab) && capture().current();
  }
  function begin(tab: CompareTab) {
    if (!live(tab)) return;
    const state = requests.get(tab) ?? { load: 0, combined: 0 };
    state.cancel?.();
    requests.set(tab, state);
    const generation = ++state.load;
    ++state.combined;
    tab.combinedLoading = false;
    const source = capture();
    return { ...source, current: () => source.current() && live(tab) && generation === state.load };
  }

  async function openComparison(left: string, right: string, mode: CompareTab["mode"]) {
    const workspace = useWorkspaceStore();
    if (!workspace.repoPath || !workspace.repoId || !capture().current()) return;
    const id = `${mode === "refs" ? "compare-refs" : "compare"}:${left}:${right}`;
    let tab = tabs.value.find((t) => t.id === id);
    if (!tab) {
      tab = {
        id,
        get title() {
          return comparisonTitle(this);
        },
        left,
        right,
        mode,
        files: [],
        leftOnly: [],
        rightOnly: [],
        fileListState: "loading",
        get loading() {
          return this.fileListState === "loading";
        },
        combinedLoading: false,
        error: null,
        combined: null,
      };
      tabs.value = [...tabs.value, tab];
    }
    tab = tabs.value.find((t) => t.id === id)!;
    const reusePending = tab.left === left && tab.right === right && tab.mode === mode;
    // A tab can have been swapped since it was opened. A new explicit action
    // uses its requested targets; activating or refreshing the tab keeps them.
    tab.left = left;
    tab.right = right;
    tab.mode = mode;
    activeId.value = id;
    useLayoutStore().activeEditorKind = "compare";
    // Repeated open actions reveal the same in-progress comparison. Explicit
    // reload/swap still start a new generation and supersede earlier results.
    if (reusePending) {
      const pending = requests.get(tab)?.pending;
      if (tab.loading && pending) return await pending;
      if (tab.combinedLoading) return tab;
    }
    return await reload(tab);
  }

  function compareVersions(a: string, b: string) {
    return openComparison(a, b, "commits");
  }

  function compareWithLocal(rev: string) {
    return openComparison(rev, "WORKTREE", "local");
  }

  function compareRefs(left: string, right: string) {
    return openComparison(left, right, "refs");
  }

  async function reload(tab: CompareTab) {
    const source = begin(tab);
    if (!source || !source.path || !source.repoId) return;
    const state = requests.get(tab)!;
    const pending = loadComparison(tab, source);
    state.pending = pending;
    try {
      return await pending;
    } finally {
      if (state.pending === pending) delete state.pending;
    }
  }

  async function loadComparison(tab: CompareTab, source: NonNullable<ReturnType<typeof begin>>) {
    const { left, right } = tab;
    tab.fileListState = "loading";
    tab.error = null;
    tab.combined = null;
    try {
      const backend = getBackend();
      const reads = Promise.all([
        tab.mode === "refs"
          ? backend.logQuery({
              repoId: source.repoId,
              path: source.path,
              limit: 200,
              filters: { revisions: [`${left}..${right}`] },
            })
          : undefined,
        tab.mode === "refs"
          ? backend.logQuery({
              repoId: source.repoId,
              path: source.path,
              limit: 200,
              filters: { revisions: [`${right}..${left}`] },
            })
          : undefined,
        backend.diffRefs({
          repoId: source.repoId,
          path: source.path,
          left,
          right,
        }),
      ]);
      const result = await waitForRead(tab, source.current, reads);
      if (result.cancelled || !source.current()) return;
      const [leftPage, rightPage, files] = result.value;
      tab.rightOnly = leftPage?.commits ?? []; // commits in right not in left
      tab.leftOnly = rightPage?.commits ?? [];
      tab.files = files.files;
      tab.left = files.left;
      tab.right = files.right;
      tab.fileListState = "ready";
      return tab;
    } catch (e) {
      if (source.current()) {
        tab.error = formatErrorMessage(e);
        tab.fileListState = "failed";
      }
    }
  }

  async function swap(id: string) {
    const tab = tabs.value.find((t) => t.id === id);
    if (!tab || !live(tab)) return;
    const left = tab.left;
    tab.left = tab.right;
    tab.right = left;
    await reload(tab);
  }

  async function openFile(tab: CompareTab, filePath: string, origPath?: string | null) {
    if (!live(tab) || tab.loading || tab.combinedLoading || tab.error) return;
    const file = tab.files.find(
      (item) => item.path === filePath && (item.origPath ?? null) === (origPath ?? null),
    );
    if (!file) return;
    const diffs = useDiffStore();
    await diffs.openRevDiff(file.path, tab.left, tab.right, file.origPath ?? undefined);
  }

  async function showCombined(tab: CompareTab) {
    const source = capture();
    if (
      !source.current() ||
      !source.path ||
      !source.repoId ||
      !live(tab) ||
      tab.fileListState !== "ready" ||
      tab.combinedLoading
    )
      return;
    const state = requests.get(tab);
    if (!state) return;
    const generation = ++state.combined;
    const { left, right } = tab;
    const current = () =>
      source.current() &&
      live(tab) &&
      generation === state.combined &&
      tab.left === left &&
      tab.right === right;
    tab.error = null;
    tab.combined = null;
    tab.combinedLoading = true;
    try {
      // The combined endpoint takes the destination first, including WORKTREE.
      const preview = getBackend().diffCombined({
        repoId: source.repoId,
        path: source.path,
        left: right,
        right: left,
        limit: 50,
      });
      const result = await waitForRead(tab, current, preview);
      if (!result.cancelled && current()) tab.combined = result.value;
    } catch (e) {
      if (current()) tab.error = formatErrorMessage(e);
    } finally {
      if (current()) tab.combinedLoading = false;
    }
  }

  function closeTab(id: string) {
    const tab = tabs.value.find((t) => t.id === id);
    if (tab) requests.get(tab)?.cancel?.();
    tabs.value = tabs.value.filter((t) => t.id !== id);
    if (activeId.value === id) {
      activeId.value = tabs.value[tabs.value.length - 1]?.id ?? null;
    }
  }

  return {
    tabs,
    activeId,
    compareVersions,
    compareWithLocal,
    compareRefs,
    swap,
    openFile,
    showCombined,
    closeTab,
    reload,
  };
});
