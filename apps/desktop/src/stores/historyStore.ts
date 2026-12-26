import { defineStore } from "pinia";
import { markRaw, onScopeDispose, ref } from "vue";
import {
  cancelLineHistory,
  lineLabel,
  loadLinePage,
  type EditorRange,
  type LineHistory,
} from "./lineHistory";
import { getBackend } from "@/lib/backend";
import type { DiffFileResult, HistoryCommit } from "@/lib/backend";
import { useLayoutStore } from "./layoutStore";
import { useDiffStore } from "./diffStore";
import { formatErrorMessage } from "@/lib/errors";
import { useRepositoryAction } from "@/composables/useRepositoryAction";
import { i18n } from "@/i18n";
import { useJobsStore } from "./jobsStore";

function sameHistoryBoundary(left: HistoryCommit, right: HistoryCommit) {
  // A replace object or a different rename-follow route can retain the SHA.
  return (
    left.sha === right.sha &&
    left.shortSha === right.shortSha &&
    left.subject === right.subject &&
    left.author === right.author &&
    left.authorEmail === right.authorEmail &&
    left.authorTime === right.authorTime &&
    left.pathAtCommit === right.pathAtCommit &&
    left.origPath === right.origPath &&
    left.status === right.status &&
    left.parents.length === right.parents.length &&
    left.parents.every((parent, index) => parent === right.parents[index])
  );
}

export type HistoryTab = {
  id: string;
  filePath: string;
  title: string;
  allBranches: boolean;
  line?: LineHistory;
  commits: HistoryCommit[];
  truncated: boolean;
  nextOffset: number;
  selectedSha: string | null;
  selectedIndexHint?: number;
  loading: boolean;
  error: string | null;
  diff: DiffFileResult | null;
  diffLoading: boolean;
  diffError: string | null;
};

export function historyRevisionIndex(
  tab: HistoryTab,
  sha: string | null,
  hint = tab.selectedIndexHint,
) {
  if (sha === null) return -1;
  if (hint !== undefined && tab.commits[hint]?.sha === sha) return hint;
  return tab.commits.findIndex((commit) => commit.sha === sha);
}

export const useHistoryStore = defineStore("history", () => {
  const tabs = ref<HistoryTab[]>([]);
  const activeId = ref<string | null>(null);
  const cancelReads = () => tabs.value.forEach(cancelLineHistory);
  onScopeDispose(cancelReads);
  const capture = useRepositoryAction(() => {
    cancelReads();
    tabs.value = [];
    activeId.value = null;
  });
  const requests = new WeakMap<HistoryTab, { load: number; selection: number }>();
  function live(tab: HistoryTab) {
    return tabs.value.includes(tab) && capture().current();
  }
  function stateFor(tab: HistoryTab) {
    let state = requests.get(tab);
    if (!state) {
      state = { load: 0, selection: 0 };
      requests.set(tab, state);
    }
    return state;
  }
  const tabId = (filePath: string, allBranches: boolean) =>
    `history:${JSON.stringify([filePath, allBranches])}`;

  function openFileHistory(filePath: string, allBranches = false) {
    return openHistory(filePath, allBranches);
  }

  function openLineHistory(filePath: string, range: EditorRange, text: string) {
    return openHistory(filePath, false, {
      snapshot: markRaw({ kind: "editor" as const, file: filePath, ...range, text }),
      anchor: null,
      patches: markRaw(new Map()),
      jobId: null,
    });
  }

  async function openHistory(filePath: string, allBranches: boolean, line?: LineHistory) {
    const source = capture();
    if (!source.current() || !source.repoId) return;
    const id = line
      ? `lines:${JSON.stringify([filePath, line.snapshot.start, line.snapshot.end])}`
      : tabId(filePath, allBranches);
    let tab = tabs.value.find((t) => t.id === id);
    const existing = !!tab;
    if (!tab) {
      tab = {
        id,
        filePath,
        line,
        get title() {
          if (this.line)
            return String(
              i18n.global.t("lineHistory.title", {
                file: this.filePath.split(/[\\/]/).pop() ?? this.filePath,
                lines: lineLabel(this.line.snapshot),
              }),
            );
          return String(
            i18n.global.t(this.allBranches ? "history.allBranchesTabTitle" : "history.tabTitle", {
              file: this.filePath.split(/[\\/]/).pop() ?? this.filePath,
            }),
          );
        },
        allBranches,
        commits: [],
        truncated: false,
        nextOffset: 0,
        selectedSha: null,
        loading: false,
        error: null,
        diff: null,
        diffLoading: false,
        diffError: null,
      };
      tabs.value = [...tabs.value, tab];
    }
    tab = tabs.value.find((t) => t.id === id)!;
    activeId.value = id;
    useLayoutStore().activeEditorKind = "history";
    if (line && existing) {
      cancelLineHistory(tab);
      tab.line = line;
    }
    if (!existing || line) await load(tab, true);
  }

  async function load(tab: HistoryTab, reset: boolean) {
    const source = capture();
    if (!source.current() || !source.path || !source.repoId || !live(tab)) return;
    if (!reset && (tab.loading || !tab.truncated)) return;
    const state = stateFor(tab);
    const generation = ++state.load;
    const current = () => source.current() && live(tab) && generation === state.load;
    const boundary = reset ? undefined : tab.commits.at(-1);
    const offset = reset ? 0 : Math.max(0, tab.nextOffset - 1);
    tab.loading = true;
    tab.error = null;
    if (reset) {
      ++state.selection;
      tab.commits = [];
      tab.truncated = false;
      tab.nextOffset = 0;
      tab.selectedSha = null;
      tab.selectedIndexHint = undefined;
      tab.diff = null;
      tab.diffError = null;
      tab.diffLoading = false;
    }
    try {
      if (tab.line) {
        await loadLinePage(
          tab,
          tab.line,
          { repoId: source.repoId, path: source.path },
          reset,
          current,
        );
        if (current() && !tab.selectedSha && tab.commits[0]) {
          await select(tab, tab.commits[0].sha, 0);
        }
        return;
      }
      const page = await useJobsStore().run(
        String(i18n.global.t("history.readingHistory", { file: tab.filePath })),
        source.path,
        () =>
          getBackend().fileHistory({
            repoId: source.repoId,
            path: source.path,
            filePath: tab.filePath,
            offset,
            limit: reset ? 100 : 101,
            allBranches: tab.allBranches,
          }),
      );
      if (!current()) return;
      if (reset) tab.commits = page.commits;
      else {
        const first = page.commits[0];
        const seen = new Set(tab.commits.map((c) => c.sha));
        const added = page.commits.slice(1);
        if (
          !boundary ||
          !first ||
          !sameHistoryBoundary(boundary, first) ||
          page.nextOffset !== offset + page.commits.length ||
          (page.truncated && !added.length) ||
          added.some((commit) => {
            if (seen.has(commit.sha)) return true;
            seen.add(commit.sha);
            return false;
          })
        )
          throw new Error(String(i18n.global.t("history.historyChanged")));
        // Publish only after the whole page is checked. Keep the list's identity
        // at EOF so its scroll position and the selected diff stay unchanged.
        if (added.length) tab.commits = [...tab.commits, ...added];
      }
      tab.truncated = page.truncated;
      tab.nextOffset = page.nextOffset;
      // Reading a diff does not keep the history page itself busy.
      tab.loading = false;
      if (!tab.selectedSha && page.commits[0]) {
        await select(tab, page.commits[0].sha);
      }
    } catch (e) {
      if (current()) tab.error = formatErrorMessage(e);
    } finally {
      if (current()) tab.loading = false;
    }
  }

  async function select(tab: HistoryTab, sha: string, indexHint?: number) {
    const source = capture();
    if (!source.current() || !source.path || !source.repoId || !live(tab)) return;
    const index = historyRevisionIndex(tab, sha, indexHint);
    const commit = tab.commits[index];
    if (!commit) return;
    tab.selectedIndexHint = index;
    if (tab.line) {
      tab.selectedSha = sha;
      return;
    }
    if (tab.selectedSha === sha && (tab.diffLoading || tab.diff)) return;
    const state = stateFor(tab);
    const generation = ++state.selection;
    const current = () => source.current() && live(tab) && generation === state.selection;
    tab.selectedSha = sha;
    tab.diff = null;
    tab.diffError = null;
    tab.diffLoading = true;
    const parent = commit.parents[0] ?? "EMPTY";
    const pathAt = commit.pathAtCommit;
    const leftPath = commit.origPath ?? pathAt;
    try {
      const diff = await useJobsStore().run(
        String(i18n.global.t("history.readingDiff", { file: pathAt, rev: sha.slice(0, 7) })),
        source.path,
        () =>
          getBackend().diffFileAt({
            repoId: source.repoId,
            path: source.path,
            filePath: pathAt,
            leftRev: parent,
            rightRev: sha,
            leftPath: typeof leftPath === "string" ? leftPath : pathAt,
          }),
      );
      if (current()) tab.diff = diff;
    } catch (e) {
      if (current()) tab.diffError = formatErrorMessage(e);
    } finally {
      if (current()) tab.diffLoading = false;
    }
  }

  async function compareLocal(tab: HistoryTab) {
    if (!live(tab) || tab.line) return;
    const commit = tab.commits[historyRevisionIndex(tab, tab.selectedSha)];
    if (!commit) return;
    await useDiffStore().openRevDiff(tab.filePath, commit.sha, "WORKTREE", commit.pathAtCommit);
  }

  function closeTab(id: string) {
    const tab = tabs.value.find((t) => t.id === id);
    if (tab) cancelLineHistory(tab);
    tabs.value = tabs.value.filter((t) => t.id !== id);
    if (activeId.value === id) {
      activeId.value = tabs.value[tabs.value.length - 1]?.id ?? null;
    }
  }

  async function toggleAllBranches(id: string) {
    const tab = tabs.value.find((t) => t.id === id);
    if (!tab || tab.line || !live(tab)) return;
    const nextId = tabId(tab.filePath, !tab.allBranches);
    if (tabs.value.some((t) => t.id === nextId)) {
      activeId.value = nextId;
      return;
    }
    tab.id = nextId;
    if (activeId.value === id) activeId.value = nextId;
    tab.allBranches = !tab.allBranches;
    await load(tab, true);
  }

  return {
    tabs,
    activeId,
    openFileHistory,
    openLineHistory,
    load,
    select,
    compareLocal,
    closeTab,
    toggleAllBranches,
  };
});
