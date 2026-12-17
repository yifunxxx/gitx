import { defineStore } from "pinia";
import { ref, shallowRef, watch } from "vue";
import { getBackend } from "@/lib/backend";
import { formatErrorMessage } from "@/lib/errors";
import { revisionLabel } from "@/lib/revisionLabel";
import type { DiffFileResult, DiffSide, IgnoreWhitespace, StagingDiffResult } from "@/lib/backend";
import { useWorkspaceStore } from "./workspaceStore";
import { useLayoutStore } from "./layoutStore";
import { sameDiffResult } from "@/features/diff/sameDiffResult";
import { isLiveComparison } from "@/features/diff/comparisonSources";
import { diffViewKey, type DiffPaneSide, type DiffPaneSnapshot, type DiffPaneViewState } from "@/features/diff/diffViewState";

export type StagingFile = { path: string; headPath?: string; indexPath?: string };

type StagingView = Omit<StagingFile, "path"> & {
  result?: StagingDiffResult;
  chain?: StagingFile[];
  reveal?: "first" | "last";
};

export type DiffTab = {
  id: string;
  path: string;
  left: DiffSide;
  right: DiffSide;
  leftRev?: string;
  rightRev?: string;
  leftPath?: string;
  title: string;
  result: DiffFileResult | null;
  loading: boolean;
  /** Distinguishes omitted full texts from an intentionally absent file side. */
  textsLoaded?: boolean;
  error?: string | null;
  unified: boolean;
  ignoreWhitespace: IgnoreWhitespace;
  collapseUnchanged: boolean;
  kind: "file" | "combined" | "compare";
  staging?: StagingView;
  commitPreview?: boolean;
  /** Changes only when this tab receives different content. */
  contentVersion?: number;
};

export const useDiffStore = defineStore("diff", () => {
  // Tab updates replace their slot/array; diff payloads are read-only snapshots.
  // Avoid tracking every hunk and line while preparing large editor documents.
  const tabs = shallowRef<DiffTab[]>([]);
  const activeId = ref<string | null>(null);
  let nextContentVersion = 0;
  const paneStates = new Map<string, {
    key: string;
    panes: Partial<Record<DiffPaneSide, DiffPaneViewState>>;
  }>();
  /** Per-tab load generation — stale responses are dropped. */
  const loadGen = new Map<string, number>();
  const pendingReads = new Map<string, Promise<void>>();
  // Hidden tabs keep their paint and coalesce repository events into one read
  // when shown again. A Set avoids reactive churn for every hidden tab.
  const staleTabs = new Set<string>();
  let nextGeneration = 0;
  const workspace = useWorkspaceStore();
  const layout = useLayoutStore();
  watch(
    () => [workspace.repoPath, workspace.repoId, workspace.navigationToken()],
    () => {
      loadGen.clear();
      pendingReads.clear();
      staleTabs.clear();
      paneStates.clear();
      tabs.value = [];
      activeId.value = null;
      lastPerf.value = null;
    },
    { flush: "sync" },
  );
  /** Optional perf marks for __gitxDiffPerf. */
  const lastPerf = ref<{
    id: string;
    invokeMs: number;
    includeTexts: boolean;
    hunkCount: number;
  } | null>(null);

  function bumpGen(id: string): number {
    const g = ++nextGeneration;
    loadGen.set(id, g);
    return g;
  }

  function isCurrent(id: string, gen: number) {
    return loadGen.get(id) === gen;
  }

  /** Read the current snapshot; captured tab objects may have been replaced. */
  function liveTab(id: string): DiffTab | undefined {
    return tabs.value.find((t) => t.id === id);
  }

  function refreshVisibleTab() {
    const id = activeId.value;
    if (layout.activeEditorKind !== "diff" ||
      (layout.bottomOpen && layout.bottomMaximized) || !id || !staleTabs.has(id)) return;
    return reloadTab(id, { soft: true });
  }

  /** Repository events invalidate live sources; only the visible tab reads now. */
  function refreshLiveTabs() {
    for (const tab of tabs.value) {
      if (tab.kind === "file" || isLiveComparison(tab)) staleTabs.add(tab.id);
    }
    return refreshVisibleTab();
  }

  watch(
    () => [activeId.value, layout.activeEditorKind, layout.bottomOpen, layout.bottomMaximized],
    () => { void refreshVisibleTab(); },
    // Mark the revealed cached tab loading before its write controls render.
    { flush: "sync" },
  );

  function savePaneViewState(id: string, snapshot: DiffPaneSnapshot) {
    const tab = liveTab(id);
    // An outgoing pane may finish unmounting after a close, refresh or navigation.
    if (!tab || diffViewKey(tab) !== snapshot.key) return;
    let saved = paneStates.get(id);
    if (!saved || saved.key !== snapshot.key) {
      saved = { key: snapshot.key, panes: {} };
      paneStates.set(id, saved);
    }
    saved.panes[snapshot.side] = snapshot.state;
  }

  function getPaneViewState(id: string, side: DiffPaneSide) {
    const tab = liveTab(id);
    const saved = paneStates.get(id);
    return tab && saved?.key === diffViewKey(tab) ? saved.panes[side] : undefined;
  }

  /** Publish every change through a new array so shallow consumers update. */
  function patchTab(id: string, patch: Partial<DiffTab>) {
    const i = tabs.value.findIndex((t) => t.id === id);
    if (i < 0) return;
    // Keep previous tab/result snapshots stable for readers and cached panes.
    const next: DiffTab = { ...tabs.value[i]!, ...patch };
    tabs.value = [...tabs.value.slice(0, i), next, ...tabs.value.slice(i + 1)];
  }

  function ensureTab(init: DiffTab): DiffTab {
    const existing = liveTab(init.id);
    if (existing) return existing;
    tabs.value = [...tabs.value, init];
    return liveTab(init.id)!;
  }

  async function openFileDiff(
    filePath: string,
    left: DiffSide = "index",
    right: DiffSide = "worktree",
    opts?: { force?: boolean; leftPath?: string; commitPreview?: boolean },
  ) {
    const workspace = useWorkspaceStore();
    if (!workspace.repoPath || !workspace.repoId) return;

    const leftPath = opts?.leftPath && opts.leftPath !== filePath ? opts.leftPath : undefined;
    const fileId = leftPath
      ? `file:${JSON.stringify([left, right, filePath, leftPath])}`
      : `${left}:${right}:${filePath}`;
    // An explicit Diff owns a durable tab. The Commit preview is replaceable,
    // and cannot recycle or close an explicit tab for the same path and sides.
    const id = opts?.commitPreview ? `commit-preview:${fileId}` : fileId;
    const previousPreview = opts?.commitPreview ? tabs.value.find((entry) => entry.commitPreview) : undefined;
    const tab = ensureTab({
      id,
      path: filePath,
      left,
      right,
      leftPath,
      title: filePath.split(/[\\/]/).pop() ?? filePath,
      result: null,
      loading: true,
      unified: false,
      ignoreWhitespace: "none",
      collapseUnchanged: true,
      kind: "file",
      ...(opts?.commitPreview ? { commitPreview: true } : {}),
    });
    if (previousPreview && previousPreview.id !== id) closeTab(previousPreview.id);
    const refresh = !!opts?.force || staleTabs.has(id);
    const pending = refresh ? undefined : pendingReads.get(id);
    // This entry point owns the read; activation must not also start one.
    if (refresh || !tab.result) staleTabs.delete(id);
    activeId.value = id;
    layout.activeEditorKind = "diff";

    if (pending) return await pending;
    // Fresh cached tabs reactivate instantly; invalidated tabs catch up once.
    if (tab.result) {
      if (refresh) await reloadTab(id, { soft: true });
      return;
    }
    await reloadTab(id);
  }

  async function openStagingDiff(path: string, headPath?: string, indexPath?: string, chain?: StagingFile[]) {
    if (!workspace.repoPath || !workspace.repoId) return;
    const grouped = chain && chain.length > 1 ? [...chain] : undefined;
    const id = grouped ? `three-side-group:${JSON.stringify(grouped)}` : `three-side:${JSON.stringify([path, headPath, indexPath])}`;
    const tab = ensureTab({
      id, path, left: "head", right: "worktree", kind: "file", staging: { headPath, indexPath, chain: grouped },
      title: path.split("/").at(-1) ?? path,
      result: null, loading: true, unified: false, ignoreWhitespace: "none", collapseUnchanged: false,
    });
    const stale = staleTabs.delete(id);
    activeId.value = id;
    layout.activeEditorKind = "diff";
    const pending = pendingReads.get(id);
    if (pending && !stale) return pending;
    if (stale || !tab.staging?.result) await reloadTab(id);
  }

  async function moveStagingFile(id: string, direction: 1 | -1) {
    const tab = liveTab(id);
    const chain = tab?.staging?.chain;
    if (!tab || !chain || activeId.value !== id) return;
    const current = chain.findIndex((file) => file.path === tab.path);
    const next = current < 0 ? undefined : chain[current + direction];
    if (!next) return;
    patchTab(id, {
      path: next.path,
      title: next.path.split("/").at(-1) ?? next.path,
      staging: { headPath: next.headPath, indexPath: next.indexPath, chain, reveal: direction > 0 ? "first" : "last" },
    });
    await reloadTab(id);
  }

  async function openRevDiff(
    filePath: string,
    leftRev: string,
    rightRev: string,
    leftPath?: string,
  ) {
    const workspace = useWorkspaceStore();
    if (!workspace.repoPath || !workspace.repoId) return;
    const originalPath = leftPath && leftPath !== filePath ? leftPath : undefined;
    const id = `rev:${JSON.stringify([leftRev, rightRev, filePath, originalPath ?? null])}`;
    const tab = ensureTab({
      id,
      path: filePath,
      left: "head",
      right: "worktree",
      leftRev,
      rightRev,
      leftPath: originalPath,
      title: `${filePath.split(/[\\/]/).pop() ?? filePath} (${revisionLabel(leftRev)}…${revisionLabel(rightRev)})`,
      result: null,
      loading: true,
      unified: false,
      ignoreWhitespace: "none",
      collapseUnchanged: true,
      kind: "compare",
    });
    const pending = staleTabs.has(id) ? undefined : pendingReads.get(id);
    const refresh = isLiveComparison(tab) || staleTabs.has(id);
    if (refresh || !tab.result) staleTabs.delete(id);
    activeId.value = id;
    layout.activeEditorKind = "diff";
    if (pending) return await pending;
    if (tab.result) {
      if (refresh) await reloadTab(id, { soft: true });
      return;
    }
    await reloadTab(id);
  }

  async function reloadTab(
    tabOrId: DiffTab | string,
    opts?: { soft?: boolean; leftPath?: string | null; includeTexts?: boolean },
  ) {
    const workspace = useWorkspaceStore();
    if (!workspace.repoPath || !workspace.repoId) return;
    const id = typeof tabOrId === "string" ? tabOrId : tabOrId.id;
    const tab = liveTab(id);
    if (!tab) return;

    // Consume only events known at start; events during this read stay pending.
    staleTabs.delete(id);
    const gen = bumpGen(id);
    // Keep existing paint during refresh, but always expose the pending state.
    patchTab(id, { loading: true, error: null });
    // Collapsed default: skip full texts on the wire until Expand asks for them.
    const includeTexts =
      opts?.includeTexts ??
      (!tab.collapseUnchanged ||
        tab.textsLoaded ||
        tab.result?.leftText != null ||
        tab.result?.rightText != null);
    const pending = readTab(id, gen, includeTexts, opts?.leftPath);
    pendingReads.set(id, pending);
    try {
      await pending;
    } finally {
      // An older completion must not remove a refresh or same-id reopening.
      if (pendingReads.get(id) === pending) pendingReads.delete(id);
    }
  }

  async function readTab(id: string, gen: number, includeTexts: boolean, leftPath?: string | null) {
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    try {
      const backend = getBackend();
      let result: DiffFileResult;
      // Re-read live fields after possible concurrent patches.
      const live = liveTab(id)!;
      if (live.staging) {
        const result = await backend.stagingDiff({ path: workspace.repoPath!, filePath: live.path,
          headPath: live.staging.headPath ?? null, indexPath: live.staging.indexPath ?? null });
        if (!isCurrent(id, gen)) return;
        const prev = liveTab(id)?.staging?.result;
        if (prev && sameDiffResult(prev.headToIndex, result.headToIndex) && sameDiffResult(prev.indexToLocal, result.indexToLocal)) return;
        patchTab(id, { staging: { ...live.staging, result }, contentVersion: ++nextContentVersion });
        return;
      }
      if ((live.leftRev !== undefined && live.rightRev !== undefined) || live.leftPath) {
        result = await backend.diffFileAt({
          repoId: workspace.repoId,
          path: workspace.repoPath,
          filePath: live.path,
          leftRev: live.leftRev ?? live.left.toUpperCase(),
          rightRev: live.rightRev ?? live.right.toUpperCase(),
          leftPath: leftPath ?? live.leftPath ?? null,
          ignoreWhitespace: live.ignoreWhitespace,
          includeTexts,
        });
      } else {
        result = await backend.diffFile({
          repoId: workspace.repoId,
          path: workspace.repoPath,
          filePath: live.path,
          left: live.left,
          right: live.right,
          ignoreWhitespace: live.ignoreWhitespace,
          includeTexts,
        });
      }
      if (!isCurrent(id, gen)) return;
      const prev = liveTab(id)?.result;
      if (prev && sameDiffResult(prev, result)) {
        patchTab(id, { textsLoaded: includeTexts });
        // Unchanged content — keep paint, skip assign thrash.
        return;
      }
      paneStates.delete(id);
      patchTab(id, { result, contentVersion: ++nextContentVersion, textsLoaded: includeTexts });
      const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();
      lastPerf.value = {
        id,
        invokeMs: Math.round(t1 - t0),
        includeTexts,
        hunkCount: result.hunks.length,
      };
      if (typeof window !== "undefined") {
        (window as Window & { __gitxDiffPerf?: typeof lastPerf.value }).__gitxDiffPerf =
          lastPerf.value;
      }
    } catch (error) {
      if (isCurrent(id, gen)) patchTab(id, { error: formatErrorMessage(error) });
    } finally {
      if (isCurrent(id, gen)) patchTab(id, { loading: false });
    }
  }

  function closeTab(id: string) {
    bumpGen(id);
    pendingReads.delete(id);
    staleTabs.delete(id);
    paneStates.delete(id);
    tabs.value = tabs.value.filter((t) => t.id !== id);
    loadGen.delete(id);
    if (activeId.value === id) {
      activeId.value = tabs.value[tabs.value.length - 1]?.id ?? null;
    }
  }

  function setUnified(id: string, unified: boolean) {
    if (liveTab(id)?.unified !== unified) paneStates.delete(id);
    patchTab(id, { unified });
  }

  async function setIgnoreWhitespace(id: string, mode: IgnoreWhitespace) {
    const tab = liveTab(id);
    if (!tab) return;
    patchTab(id, { ignoreWhitespace: mode });
    await reloadTab(id, {
      includeTexts: !tab.collapseUnchanged || !!tab.textsLoaded,
    });
  }

  async function setCollapseUnchanged(id: string, value: boolean) {
    const tab = liveTab(id);
    if (!tab) return;
    if (tab.collapseUnchanged !== value) paneStates.delete(id);
    patchTab(id, { collapseUnchanged: value });
    // Expanding needs full texts; fetch lazily if missing.
    const live = liveTab(id);
    if (
      !value &&
      live?.result &&
      !live.textsLoaded &&
      !live.result.binary &&
      !live.result.tooLarge
    ) {
      await reloadTab(id, { soft: true, includeTexts: true });
    }
  }

  async function stageHunks(filePath: string, hunkIndexes: number[]) {
    const workspace = useWorkspaceStore();
    if (!workspace.repoPath || !workspace.repoId) return;
    const backend = getBackend();
    await backend.stageHunks({
      repoId: workspace.repoId,
      path: workspace.repoPath,
      filePath,
      hunkIndexes,
    });
  }

  async function unstageHunks(filePath: string, hunkIndexes: number[]) {
    const workspace = useWorkspaceStore();
    if (!workspace.repoPath || !workspace.repoId) return;
    const backend = getBackend();
    await backend.unstageHunks({
      repoId: workspace.repoId,
      path: workspace.repoPath,
      filePath,
      hunkIndexes,
    });
  }

  return {
    tabs,
    activeId,
    lastPerf,
    savePaneViewState,
    getPaneViewState,
    openFileDiff,
    openStagingDiff,
    moveStagingFile,
    openRevDiff,
    closeTab,
    setUnified,
    setIgnoreWhitespace,
    setCollapseUnchanged,
    stageHunks,
    unstageHunks,
    reloadTab,
    refreshLiveTabs,
  };
});
