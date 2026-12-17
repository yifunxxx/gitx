/** Reachability over the loaded Git graph, independent of row order. */
export function currentBranchCommits(commits: readonly { sha: string; parents: string[]; refs: string[] }[]): Set<string> {
  const bySha = new Map(commits.map(commit => [commit.sha, commit]));
  const head = commits.find(commit => commit.refs.some(ref => ref === "HEAD" || ref.startsWith("HEAD -> ")));
  const seen = new Set<string>();
  const pending = head ? [head.sha] : [];
  while (pending.length) {
    const sha = pending.pop()!;
    const commit = bySha.get(sha);
    if (!commit || seen.has(sha)) continue;
    seen.add(sha);
    for (const parent of commit.parents) if (!seen.has(parent)) pending.push(parent);
  }
  return seen;
}
