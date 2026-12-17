import type { FileChange } from "@/lib/backend";

export interface CommitChangeCounts {
  added: number;
  unversioned: number;
  modified: number;
  deleted: number;
}

/** Count each displayed file once, matching OpenIDEA's commit status legend. */
export function countCommitChanges(files: readonly FileChange[]): CommitChangeCounts {
  const counts: CommitChangeCounts = { added: 0, unversioned: 0, modified: 0, deleted: 0 };
  for (const file of files) {
    if (file.kind === "ignored" || file.indexStatus === "!") continue;
    if (file.kind === "untracked") counts.unversioned++;
    else if (file.kind === "added") counts.added++;
    else if (file.kind === "deleted") counts.deleted++;
    else counts.modified++;
  }
  return counts;
}
