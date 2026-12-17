import { expect, it } from "vitest";
import type { RefEntry } from "@/lib/backend";
import { logBranchListRows } from "./logBranchListRows";

function entry(name: string, kind: RefEntry["kind"], options: Partial<RefEntry> = {}): RefEntry {
  return {
    name,
    fullName: `refs/${kind === "localBranch" ? "heads" : kind === "remoteBranch" ? "remotes" : "tags"}/${name}`,
    kind,
    sha: "abc123",
    upstream: null,
    upstreamRemote: null,
    upstreamBranch: null,
    ahead: null,
    behind: null,
    isHead: false,
    subject: null,
    committerTime: null,
    peeledSha: null,
    isFavorite: false,
    ...options,
  };
}
const local = [
  entry("feature/ui", "localBranch"),
  entry("release", "localBranch"),
  entry("main", "localBranch", { isHead: true, isFavorite: true }),
  entry("develop", "localBranch", { isFavorite: true }),
];
const remote = [
  entry("origin/main", "remoteBranch"),
  entry("origin/feature/ui", "remoteBranch"),
  entry("upstream/main", "remoteBranch"),
  entry("origin/HEAD", "remoteBranch"),
];
const tags = [entry("v1.9", "tag"), entry("v1.10", "tag")];

it("groups HEAD, local branches, remote names, and version-sorted tags", () => {
  const rows = logBranchListRows(local, remote, tags, true, true);
  expect(rows.map((row) => (row.kind === "group" ? row.section : row.kind))).toEqual([
    "head",
    "local",
    "ref",
    "ref",
    "folder",
    "ref",
    "ref",
    "remote",
    "remoteGroup",
    "folder",
    "ref",
    "ref",
    "remoteGroup",
    "ref",
    "tags",
    "ref",
    "ref",
  ]);
  expect(rows[0]).toMatchObject({ kind: "head", entry: { name: "main" } });
  expect(rows.filter((row) => row.kind === "ref").map((row) => row.label)).toContain("v1.10");
  expect(
    rows.flatMap((row) => (row.kind === "ref" && row.section === "tags" ? [row.label] : [])),
  ).toEqual(["v1.10", "v1.9"]);
  expect(rows.some((row) => row.kind === "ref" && row.entry.name.endsWith("/HEAD"))).toBe(false);
});

it("collapses category, remote, and nested directory nodes without removing their headings", () => {
  const collapsed = new Set(["section:local", "remote:origin", "section:tags"]);
  const rows = logBranchListRows(local, remote, tags, true, true, collapsed);
  expect(rows.some((row) => row.kind === "ref" && row.section === "local")).toBe(false);
  expect(rows.some((row) => row.kind === "ref" && row.section === "tags")).toBe(false);
  expect(
    rows.some((row) => row.kind === "remoteGroup" && row.label === "origin" && !row.expanded),
  ).toBe(true);
  expect(rows.some((row) => row.kind === "ref" && row.entry.name.startsWith("origin/"))).toBe(
    false,
  );
  expect(rows.some((row) => row.kind === "ref" && row.entry.name.startsWith("upstream/"))).toBe(
    true,
  );

  const collapsedFolder = new Set(["folder:local:feature"]);
  const localRows = logBranchListRows(local, [], [], true, true, collapsedFolder);
  expect(
    localRows.some((row) => row.kind === "folder" && row.title === "feature" && !row.expanded),
  ).toBe(true);
  expect(localRows.some((row) => row.kind === "ref" && row.entry.name === "feature/ui")).toBe(
    false,
  );
});

it("opens matching groups during search and respects the Show Tags setting", () => {
  const collapsed = new Set(["section:local", "section:remote", "section:tags"]);
  const searching = logBranchListRows(local, remote, tags, true, true, new Set(), true);
  expect(searching[0]?.kind).not.toBe("head");
  expect(searching.some((row) => row.kind === "ref" && row.section === "local")).toBe(true);
  expect(searching.some((row) => row.kind === "ref" && row.section === "remote")).toBe(true);
  const manuallyCollapsedSearch = logBranchListRows(
    local,
    remote,
    tags,
    true,
    true,
    collapsed,
    true,
  );
  expect(manuallyCollapsedSearch.some((row) => row.kind === "ref" && row.section === "local")).toBe(
    false,
  );
  expect(
    manuallyCollapsedSearch.some((row) => row.kind === "ref" && row.section === "remote"),
  ).toBe(false);
  const withoutTags = logBranchListRows(local, remote, tags, true, false);
  expect(withoutTags.some((row) => row.kind === "group" && row.section === "tags")).toBe(false);
});

it("flattens remote names when directory grouping is disabled", () => {
  const rows = logBranchListRows(local, remote, tags, false, false);
  expect(rows.some((row) => row.kind === "remoteGroup")).toBe(false);
  expect(
    rows.flatMap((row) => (row.kind === "ref" && row.section === "remote" ? [row.label] : [])),
  ).toEqual(["origin/feature/ui", "origin/main", "upstream/main"]);
});

it("keeps the configure-remotes action available for an empty repository", () => {
  const rows = logBranchListRows([], [], [], true, true);
  expect(rows.some((row) => row.kind === "emptyRemote")).toBe(true);
  const collapsed = logBranchListRows([], [], [], true, true, new Set(["section:remote"]));
  expect(collapsed.some((row) => row.kind === "emptyRemote")).toBe(false);
});
