import type { BranchInfo, LogCommit } from "@/lib/backend";

type Commit = Pick<LogCommit, "sha" | "parents" | "refs">;
type Direction = "incoming" | "outgoing";

// Only annotate when both tips and their exclusive ancestry are on screen.
// A filtered/paged graph can omit a merge parent, so never guess from row order.
export function branchSyncMarkers(commits: readonly Commit[], branch: BranchInfo | null) {
  const markers = new Map<string, Direction>();
  if (!branch?.upstream || branch.detached || (!branch.ahead && !branch.behind)) return markers;
  const head = commits.find(c => c.refs.includes("HEAD -> " + branch.head));
  const remote = commits.find(c => c.refs.includes(branch.upstream!));
  if (!head || !remote) return markers;
  const bySha = new Map(commits.map(c => [c.sha, c]));
  function ancestors(tip: Commit) {
    const seen = new Set<string>();
    const stack = [tip.sha];
    while (stack.length) {
      const sha = stack.pop()!;
      if (seen.has(sha)) continue;
      seen.add(sha);
      const commit = bySha.get(sha);
      if (commit) stack.push(...commit.parents);
    }
    return seen;
  }
  const local = ancestors(head);
  const upstream = ancestors(remote);
  const outgoing = [...local].filter(sha => !upstream.has(sha));
  const incoming = [...upstream].filter(sha => !local.has(sha));
  if (outgoing.length !== branch.ahead || incoming.length !== branch.behind ||
      [...outgoing, ...incoming].some(sha => !bySha.has(sha))) return markers;
  for (const sha of outgoing) markers.set(sha, "outgoing");
  for (const sha of incoming) markers.set(sha, "incoming");
  return markers;
}
