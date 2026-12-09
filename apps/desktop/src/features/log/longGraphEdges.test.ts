import { expect, it } from "vitest";
import { layoutCommitGraph, layoutCommitGraphIncremental } from "./graphLayout";
import { collapseLongGraphEdges } from "./longGraphEdges";

const c = (sha: string, ...parents: string[]) => ({ sha, shortSha: sha, subject: sha, parents, refs: [] });
const history = (length = 40) => [
  c("merge", "a0", "side"),
  ...Array.from({ length }, (_, index) =>
    c(`a${index}`, index + 1 < length ? `a${index + 1}` : "root"),
  ),
  c("side", "root"),
  c("root"),
];

it("replaces a long uninterrupted side lane with opposing arrows without mutating topology", () => {
  const commits = history(),
    graph = layoutCommitGraph(commits),
    before = structuredClone(graph);
  const rows = collapseLongGraphEdges(graph, commits);
  expect(graph).toEqual(before);
  expect(rows[1]?.jumps).toEqual([
    { lane: 1, color: 1, direction: "down", targetSha: "side", targetLabel: "side", targetSubject: "side" },
  ]);
  expect(rows[40]?.jumps).toEqual([
    { lane: 1, color: 1, direction: "up", targetSha: "merge", targetLabel: "merge", targetSubject: "merge" },
  ]);
  expect(rows.slice(1, 41).every((row) => row?.hiddenLanes.has(1))).toBe(true);
  expect(rows[0]).toBeUndefined();
  expect(rows[41]).toBeUndefined();
  expect(rows.every((row) => !row?.hiddenLanes.has(0))).toBe(true);
});

it.each([19, 20, 21])("applies the 20-row threshold at a distance of %i", (distance) => {
  const commits = history(distance - 1);
  const rows = collapseLongGraphEdges(layoutCommitGraph(commits), commits);
  expect(rows.some((row) => row?.jumps.length)).toBe(distance > 20);
});

it("preserves an unfinished page then collapses it when the other endpoint is loaded", () => {
  const commits = history(),
    page = commits.slice(0, 30);
  const first = layoutCommitGraphIncremental(page);
  expect(collapseLongGraphEdges(first.layout, page).every((row) => !row)).toBe(true);
  const next = layoutCommitGraphIncremental(commits, {}, first.cursor);
  expect(next.layout.rows[0]).toBe(first.layout.rows[0]);
  expect(collapseLongGraphEdges(next.layout, commits)).toEqual(
    collapseLongGraphEdges(layoutCommitGraph(commits), commits),
  );
});

it("ends each collapsed span at a shared-lane join, keeping that entire junction", () => {
  const commits = [
    c("tip", "root"),
    ...Array.from({ length: 30 }, (_, i) => c(`orphan${i}`)),
    c("joining", "root"),
    ...Array.from({ length: 30 }, (_, i) => c(`other${i}`)),
    c("root"),
  ];
  const graph = layoutCommitGraph(commits),
    rows = collapseLongGraphEdges(graph, commits);
  expect(rows[1]?.jumps[0]?.targetSha).toBe("joining");
  expect(rows[30]?.jumps[0]?.targetSha).toBe("tip");
  expect(rows[31]).toBeUndefined();
  expect(rows[32]?.jumps[0]?.targetSha).toBe("root");
  expect(rows[61]?.jumps[0]?.targetSha).toBe("joining");
  expect(rows[62]).toBeUndefined();
});

it("never invents connections between completed and later reused lanes", () => {
  const commits = Array.from({ length: 100 }, (_, i) => c(`root${i}`));
  expect(collapseLongGraphEdges(layoutCommitGraph(commits), commits).every((row) => !row)).toBe(
    true,
  );
});

it("leaves first-parent history and missing filtered parents intact", () => {
  const commits = history();
  const first = commits.filter((c) => c.sha !== "side");
  expect(
    collapseLongGraphEdges(layoutCommitGraph(first, { firstParent: true }), first).every(
      (row) => !row,
    ),
  ).toBe(true);
  const filtered = layoutCommitGraph(first, { filtered: true });
  expect(collapseLongGraphEdges(filtered, first).every((row) => !row)).toBe(true);
  expect(filtered.rows[0]?.hiddenParents).toEqual(["side"]);
});

it("keeps every branch and every junction in a dense DAG, replacing only straight through strokes", () => {
  const commits = [
    c("merge", ...Array.from({ length: 40 }, (_, i) => `side${i}`)),
    ...Array.from({ length: 180 }, (_, i) => c(`isolated${i}`)),
    ...Array.from({ length: 40 }, (_, i) => c(`side${i}`, "root")),
    c("root"),
  ];
  const graph = layoutCommitGraph(commits),
    rows = collapseLongGraphEdges(graph, commits);
  let hidden = 0;
  rows.forEach((row, index) =>
    row?.hiddenLanes.forEach((lane) => {
      const original = graph.rows[index]!;
      expect(lane).not.toBe(original.graph.lane);
      expect(original.graph.edges).toContainEqual({ fromLane: lane, toLane: lane });
      expect(
        original.graph.edges.some((edge) => edge.fromLane !== lane && edge.toLane === lane),
      ).toBe(false);
      hidden++;
    }),
  );
  expect(hidden).toBeGreaterThan(7000);
  const jumps = rows.flatMap((row) => row?.jumps ?? []);
  expect(jumps.filter((j) => j.direction === "up")).toHaveLength(
    jumps.filter((j) => j.direction === "down").length,
  );
  expect(jumps.every((jump) => commits.some((c) => c.sha === jump.targetSha))).toBe(true);
});

it("bounds work and drawing metadata for a long single lane", () => {
  const commits = Array.from({ length: 10000 }, (_, i) =>
    c(`c${i}`, ...(i === 9999 ? [] : [`c${i + 1}`])),
  );
  expect(collapseLongGraphEdges(layoutCommitGraph(commits), commits).filter(Boolean)).toEqual([]);
});
