import { useChangesStore, type ChangesSection } from "@/stores/changesStore";
import type { DiffSide } from "@/lib/backend";
import { useDiffStore } from "@/stores/diffStore";

/** Changelists own the complete HEAD-to-worktree change, independent of staging. */
export function changeComparison(
  path: string,
  section: ChangesSection,
): {
  left: DiffSide;
  right: DiffSide;
  leftPath?: string;
} {
  // Index stages 1/2/3 lack the stage-zero blob used in the ordinary diff.
  if (section === "conflicts") return { left: "head", right: "worktree" };
  const changes = useChangesStore();
  const stagedChange = changes.staged.find((file) => file.path === path);
  const unstagedChange = changes.unstaged.find((file) => file.path === path);
  if (stagedChange?.kind === "unmerged" || unstagedChange?.kind === "unmerged") {
    // Conflicts have index stages 1/2/3, not the stage 0 used by normal Diff.
    // Show Diff stays read-only; conflict editing remains in the Merge editor.
    return { left: "head", right: "worktree" };
  }
  if (section.startsWith("changelist:") || (section === "unversioned" && !changes.stagingMode)) {
    const original = stagedChange?.origPath ?? unstagedChange?.origPath;
    return { left: "head", right: "worktree", leftPath: original ?? undefined };
  }
  if (section === "staged") {
    // Status origPath belongs to the HEAD side of a staged rename/copy.
    // The index and worktree already use the destination path.
    if (
      stagedChange?.origPath &&
      (stagedChange.indexStatus === "R" || stagedChange.indexStatus === "C")
    ) {
      return { left: "head", right: "index", leftPath: stagedChange.origPath };
    }
    return { left: "head", right: "index" };
  }
  return { left: "index", right: "worktree" };
}

export function openChangeDiff(path: string, section: ChangesSection, commitPreview = false) {
  const { left, right, leftPath } = changeComparison(path, section);
  const diffs = useDiffStore();
  const options = {
    ...(leftPath ? { leftPath } : {}),
    ...(commitPreview ? { commitPreview: true } : {}),
  };
  return leftPath || commitPreview
    ? diffs.openFileDiff(path, left, right, options)
    : diffs.openFileDiff(path, left, right);
}


export function openStagingDiff(path: string) {
  const changes = useChangesStore();
  const staged = changes.staged.find((file) => file.path === path);
  const local = changes.unstaged.find((file) => file.path === path);
  // An unstaged rename uses the source name for both HEAD and index; a
  // staged rename already moved the stage-zero entry to the new name.
  const indexPath = !staged && local?.origPath ? local.origPath : undefined;
  const headPath = staged?.origPath ?? indexPath;
  return useDiffStore().openStagingDiff(path, headPath ?? undefined, indexPath);
}
