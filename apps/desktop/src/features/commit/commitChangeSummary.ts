import type { FileChange } from "@/lib/backend";

export interface CommitChangeCounts {
  added: number;
  modified: number;
  deleted: number;
}

/** Count each displayed file once, matching OpenIDEA's commit status legend. */
export function countCommitChanges(files: readonly FileChange[]): CommitChangeCounts {
  const counts: CommitChangeCounts = { added: 0, modified: 0, deleted: 0 };
  for (const file of files) {
    if (file.kind === "ignored" || file.indexStatus === "!") continue;
    if (file.kind === "added" || file.kind === "untracked") counts.added++;
    else if (file.kind === "deleted") counts.deleted++;
    else counts.modified++;
  }
  return counts;
}
