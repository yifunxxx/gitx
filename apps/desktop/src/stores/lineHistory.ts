import { markRaw } from "vue";
import {
  getBackend,
  type DiffHunk,
  type HistoryCommit,
  type LineHistoryAnchor,
  type LineHistoryQuery,
} from "@/lib/backend";
import { formatErrorMessage } from "@/lib/errors";
import { i18n } from "@/i18n";
import type { HistoryTab } from "./historyStore";

export type EditorRange = { start: number; end: number };
export const LOCAL_LINE = "WORKTREE";

export function lineLabel({ start, end }: EditorRange) {
  return start === end ? String(start) : `${start}–${end}`;
}

export type LineHistory = {
  snapshot: Extract<LineHistoryQuery, { kind: "editor" }>;
  anchor: LineHistoryAnchor | null;
  patches: Map<string, DiffHunk[]>;
  jobId: string | null;
};

export function cancelLineHistory(tab: HistoryTab) {
  const line = tab.line;
  if (!line?.jobId) return;
  const id = line.jobId;
  line.jobId = null;
  void getBackend()
    .jobCancel(id)
    .catch(() => {
      // The job may already have finished. Its result is guarded by the caller.
    });
}

function localRow(file: string, original?: string): HistoryCommit {
  return {
    sha: LOCAL_LINE,
    shortSha: "",
    parents: [],
    subject: "",
    author: "",
    authorEmail: "",
    authorTime: 0,
    pathAtCommit: file,
    origPath: original && original !== file ? original : null,
    status: null,
  };
}

export async function loadLinePage(
  tab: HistoryTab,
  line: LineHistory,
  source: { path: string; repoId: string },
  reset: boolean,
  current: () => boolean,
) {
  cancelLineHistory(tab);
  if (reset) {
    line.anchor = null;
    line.patches.clear();
  }
  const jobId = crypto.randomUUID();
  line.jobId = jobId;
  const query: LineHistoryQuery =
    !reset && line.anchor
      ? { kind: "older", anchor: line.anchor, offset: tab.nextOffset }
      : line.snapshot;
  try {
    const page = await getBackend().lineHistory({ ...source, jobId, query });
    if (!current() || line.jobId !== jobId) return;
    const anchor = line.anchor;
    if (
      (!reset &&
        (!anchor ||
          anchor.sha !== page.anchor?.sha ||
          anchor.file !== page.anchor.file ||
          anchor.start !== page.anchor.start ||
          anchor.end !== page.anchor.end ||
          page.local.length)) ||
      (page.truncated && (!page.anchor || !page.revisions.length))
    )
      throw new Error(String(i18n.global.t("history.historyChanged")));
    const added = new Map<string, DiffHunk[]>();
    const commits: HistoryCommit[] = [];
    if (page.local.length) {
      added.set(LOCAL_LINE, page.local);
      commits.push(localRow(tab.filePath, page.anchor?.file));
    }
    for (const { commit, hunks } of page.revisions) {
      if (commit.sha === LOCAL_LINE || line.patches.has(commit.sha) || added.has(commit.sha))
        throw new Error(String(i18n.global.t("history.historyChanged")));
      added.set(commit.sha, hunks);
      commits.push(markRaw(commit));
    }
    // Keep patch bodies outside deep reactivity. Navigating the list never
    // starts a whole-file diff or a second Git command.
    for (const [sha, hunks] of added) line.patches.set(sha, hunks);
    line.anchor = page.anchor;
    tab.nextOffset += page.revisions.length;
    tab.truncated = page.truncated;
    if (commits.length) tab.commits = [...tab.commits, ...commits];
  } catch (e) {
    const message = formatErrorMessage(e);
    if (message === "Line history selection too large")
      throw new Error(String(i18n.global.t("lineHistory.tooLarge")));
    if (message === "Binary line history")
      throw new Error(String(i18n.global.t("history.binaryDiff")));
    if (typeof e === "object" && e && "code" in e && e.code === "cancelled")
      throw new Error(String(i18n.global.t("lineHistory.cancelled")));
    throw e;
  } finally {
    if (line.jobId === jobId) line.jobId = null;
  }
}
