import { expect, it } from "vitest";
import { currentBranchCommits } from "./currentBranchCommits";

it("colors only reachable commits, including both parents of a merge, regardless of date order", () => {
  const commit = (sha: string, parents: string[], refs: string[] = []) => ({ sha, parents, refs });
  expect(currentBranchCommits([
    commit("unmerged", ["base"], ["origin/main"]), commit("topic", ["base"]),
    commit("head", ["main", "topic"], ["HEAD -> main"]), commit("base", []), commit("main", ["base", "shallow"]),
  ])).toEqual(new Set(["head", "main", "topic", "base"]));
  expect(currentBranchCommits([commit("unmerged", ["base"], ["origin/main"])]).size).toBe(0);
});
