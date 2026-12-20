import { expect, it } from "vitest";
import { branchSyncMarkers } from "./branchSyncMarkers";

const branch = { head: "dev", upstream: "team/dev", ahead: 2, behind: 1, detached: false };
const commits = [
  { sha: "b", parents: ["base"], refs: ["team/dev"] },
  { sha: "a", parents: ["base"], refs: [] },
  { sha: "merge", parents: ["base", "a"], refs: ["HEAD -> dev"] },
  { sha: "extra", parents: ["base"], refs: ["other"] },
];
it("marks only commits exclusive to each tip across merges and interleaved rows", () => {
  expect(Object.fromEntries(branchSyncMarkers(commits, branch))).toEqual({
    b: "incoming", a: "outgoing", merge: "outgoing",
  });
});
it("omits indicators when ancestry or counts are incomplete or stale", () => {
  expect(branchSyncMarkers(commits.slice(1), branch).size).toBe(0);
  expect(branchSyncMarkers(commits.filter(c => c.sha !== "a"), branch).size).toBe(0);
  expect(branchSyncMarkers(commits, { ...branch, ahead: 3 }).size).toBe(0);
  expect(branchSyncMarkers(commits, { ...branch, detached: true }).size).toBe(0);
});
