import { describe, expect, it } from "vitest";
import { buildLogTreeRows } from "./buildLogTreeRows";
import type { LogCommit } from "@/lib/backend";

const commit = (sha: string, parents: string[] = [], refs: string[] = []): LogCommit => ({
  sha,
  shortSha: sha,
  parents,
  refs,
  subject: sha,
  author: "A",
  authorEmail: "a@b.c",
  authorTime: 0,
  graph: { lane: 0, edges: [], color: 0 },
});

describe("buildLogTreeRows", () => {
  it("keeps shared-tip aliases on their commit without creating empty groups", () => {
    const refs = ["HEAD -> main", "main", "origin/main", "release", "tag: v1"];
    const commits = [commit("tip", ["root"], refs), commit("root")];
    const rows = buildLogTreeRows(commits);
    expect(rows.map((row) => row.key)).toEqual(["branch:main", "commit:tip", "commit:root"]);
    expect(rows[1]).toMatchObject({ kind: "commit", commit: { refs } });
    expect(rows[1]!.kind === "commit" && rows[1]!.commit).toBe(commits[0]);
  });

  it("does not add empty ancestor groups but keeps distinct branch chains", () => {
    const commits = [
      commit("tip", ["shared"], ["main"]),
      commit("side", ["shared"], ["topic", "origin/topic"]),
      commit("shared", ["root"], ["old-tip"]),
      commit("root", [], ["base"]),
    ];
    const rows = buildLogTreeRows(commits);
    expect(rows.map((row) => row.key)).toEqual([
      "branch:main", "commit:tip", "commit:shared", "commit:root", "branch:topic", "commit:side",
    ]);
    expect(rows.filter((row) => row.kind === "commit").map((row) => row.commit.refs)).toEqual([
      ["main"], ["old-tip"], ["base"], ["topic", "origin/topic"],
    ]);
  });

  it("bounds visible groups by their nonempty commit chains under thousands of aliases", () => {
    const aliases = Array.from({ length: 6000 }, (_, index) => `alias-${index}`);
    const commits = [commit("tip", ["root"], ["main", ...aliases]), commit("root"), commit("orphan")];
    const rows = buildLogTreeRows(commits);
    expect(rows.map((row) => row.key)).toEqual([
      "branch:main", "commit:tip", "commit:root", "group:other", "commit:orphan",
    ]);
    expect(commits[0]!.refs).toHaveLength(6001);
  });

  it("adds a former alias group when it gains its own commit and joins appended ancestors once", () => {
    const root = commit("root", [], ["base"]);
    const initial = [commit("tip", ["root"], ["main", "topic"])];
    expect(buildLogTreeRows(initial).map((row) => row.key)).toEqual(["branch:main", "commit:tip"]);
    const updated = [commit("new", ["root"], ["topic"]), commit("tip", ["root"], ["main"]), root];
    const rows = buildLogTreeRows(updated);
    expect(rows.map((row) => row.key)).toEqual([
      "branch:topic", "commit:new", "commit:root", "branch:main", "commit:tip",
    ]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });

  it("groups first-parent chains under branch tips and keeps leftovers", () => {
    const commits = [
      commit("f1", ["shared"], ["feature"]),
      commit("m1", ["shared"], ["HEAD -> main", "main"]),
      commit("shared", ["root"]),
      commit("orphan"),
      commit("root"),
    ];
    const rows = buildLogTreeRows(commits, "Other");
    expect(rows.filter((row) => row.kind === "branch").map((row) => row.name)).toEqual([
      "feature",
      "main",
      "Other",
    ]);
    expect(
      rows
        .filter((row) => row.kind === "commit")
        .map((row) => (row.kind === "commit" ? row.commit.sha : "")),
    ).toEqual(["f1", "shared", "root", "m1", "orphan"]);
  });

  it("emits a stable key per row", () => {
    const rows = buildLogTreeRows([commit("a", [], ["main"])], "Other");
    expect(rows.map((row) => row.key)).toEqual(["branch:main", "commit:a"]);
  });

  it("keeps branch identities distinct from the fallback group, even with matching names", () => {
    const commits = [commit("tip", [], ["HEAD -> __other__", "__other__"]), commit("merged-side")];
    const rows = buildLogTreeRows(commits, "__other__");
    expect(rows.filter((row) => row.kind === "branch").map((row) => row.name)).toEqual([
      "__other__",
      "__other__",
    ]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
    expect(rows.filter((row) => row.kind === "commit").map((row) => row.commit.sha)).toEqual([
      "tip",
      "merged-side",
    ]);
    expect(buildLogTreeRows(commits, "其他提交").map((row) => row.key)).toEqual(
      rows.map((row) => row.key),
    );
  });
});
