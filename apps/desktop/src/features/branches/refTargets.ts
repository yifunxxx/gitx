import type { RefsList } from "@/lib/backend";

/** A current branch name is not a revision: a same-named tag takes precedence. */
export function currentRevision(refs: RefsList | null): string {
  return refs?.current && !refs.detached ? `refs/heads/${refs.current}` : "HEAD";
}
