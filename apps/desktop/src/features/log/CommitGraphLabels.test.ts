import { afterEach, expect, it, vi } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import { ref } from "vue";
import CommitGraphCell from "./CommitGraphCell.vue";
import { layoutCommitGraph, layoutCommitGraphIncremental } from "./graphLayout";

vi.mock("vue-i18n", () => ({
  useI18n: () => ({
    t: (key: string, args?: { parents?: string }) => `${key}:${args?.parents ?? ""}`,
    locale: ref("en"),
  }),
}));

const commit = (sha: string, parents: string[] = [], refs: string[] = []) => ({
  sha,
  shortSha: sha.slice(0, 7),
  parents,
  refs,
});
const commits = [
  commit("merge-sha", ["main-sha", "side-sha"], ["HEAD -> main"]),
  commit("main-sha", ["root-sha"]),
  commit("side-sha", ["root-sha"], ["feature/topic", "tag: v1"]),
  commit("root-sha"),
];
const layout = () => layoutCommitGraph(commits);
const wrappers: VueWrapper[] = [];
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));
function cell(index: number, props: Record<string, unknown> = {}) {
  const graph = layout();
  const wrapper = mount(CommitGraphCell, {
    props: { ...graph.rows[index]!, maxLane: graph.maxLane, ...props },
  });
  wrappers.push(wrapper);
  return wrapper;
}
const title = (wrapper: VueWrapper, path: string) => wrapper.get(path).find("title").text();

it("identifies a passing branch independently of the commit in that row", () => {
  const wrapper = cell(1);
  expect(title(wrapper, 'path[d="M 30 0 L 30 22"]')).toBe("side-sh");
  expect(wrapper.get("svg > title").text()).toBe("main-sh");
});

it("identifies each outgoing parent at an octopus fork", () => {
  const graph = layoutCommitGraph([
    commit("merge", ["first", "second", "third"], ["main"]),
    commit("first"),
    commit("second"),
    commit("third"),
  ]);
  const wrapper = cell(0, { ...graph.rows[0]!, maxLane: graph.maxLane });
  expect(wrapper.findAll("g > path").map((path) => path.find("title").text())).toEqual([
    "main",
    "second",
    "third",
  ]);
});

it("describes a joining curve by the destination lane and its node by local refs", () => {
  const wrapper = cell(2);
  expect(title(wrapper, 'path[d="M 30 11 C 30 16.5, 14 16.5, 14 22"]')).toBe("main");
  expect(title(wrapper, "circle")).toBe("feature/topic, v1");
  expect(title(wrapper, 'path[d="M 30 0 L 30 11"]')).toBe("feature/topic, v1");
});

it("retains the originating branch label on the mainline but shows the current node hash", () => {
  const wrapper = cell(1);
  expect(title(wrapper, 'path[d="M 14 11 L 14 22"]')).toBe("main");
  expect(title(wrapper, "circle")).toBe("main-sh");
});

it("retains missing-parent details on the node and the dashed hint, without leaking to a passing line", () => {
  const graph = layoutCommitGraph(
    [commit("merge", ["main", "side"]), commit("main", ["hidden-parent"]), commit("side")],
    { filtered: true },
  );
  const wrapper = cell(1, { ...graph.rows[1]!, maxLane: graph.maxLane });
  expect(title(wrapper, 'path[d="M 30 0 L 30 22"]')).toBe("side");
  expect(title(wrapper, "circle")).toBe("main — log.hiddenParents:hidden-");
  expect(title(wrapper, '[stroke-dasharray="2 2"]')).toBe("log.hiddenParents:hidden-");
  expect(wrapper.get("svg").attributes("aria-description")).toBe("log.hiddenParents:hidden-");
});

it("updates reused shapes after switching graph rows and removes obsolete labels", async () => {
  const wrapper = cell(1);
  const oldPath = wrapper.get('path[d="M 30 0 L 30 22"]').element;
  await wrapper.setProps({ laneLabels: { 0: "new-main", 1: "new-side" }, nodeLabel: "new-node" });
  expect(wrapper.get('path[d="M 30 0 L 30 22"]').element).toBe(oldPath);
  expect(title(wrapper, 'path[d="M 30 0 L 30 22"]')).toBe("new-side");
  expect(title(wrapper, "circle")).toBe("new-node");
  await wrapper.setProps({ laneLabels: {}, nodeLabel: "", hiddenParents: [] });
  expect(wrapper.findAll("title")).toHaveLength(0);
});

it("keeps the correct label on visible lines while panning across lanes", async () => {
  const wrapper = cell(1, { viewportLeft: 24, viewportWidth: 12 });
  expect(title(wrapper, 'path[d="M 30 0 L 30 22"]')).toBe("side-sh");
  expect(wrapper.find('path[d="M 14 11 L 14 22"]').exists()).toBe(false);
  await wrapper.setProps({ viewportLeft: 0, viewportWidth: 18 });
  expect(wrapper.find('path[d="M 30 0 L 30 22"]').exists()).toBe(false);
  expect(title(wrapper, 'path[d="M 14 11 L 14 22"]')).toBe("main");
});

it("does not add hit shapes, focus targets or change node and edge geometry", () => {
  const wrapper = cell(2);
  expect(wrapper.findAll("path")).toHaveLength(3);
  expect(wrapper.findAll("circle")).toHaveLength(1);
  expect(wrapper.findAll("[tabindex], button, a")).toHaveLength(0);
  expect(wrapper.get("circle").attributes("cx")).toBe("30");
  expect(wrapper.get("circle").attributes("r")).toBe("3.5");
});

it("retains labels and existing rows across incremental history loading", () => {
  const first = layoutCommitGraphIncremental(commits.slice(0, 2));
  const next = layoutCommitGraphIncremental(commits, {}, first.cursor);
  expect(next.layout.rows[1]).toBe(first.layout.rows[1]);
  const wrapper = cell(1, { ...next.layout.rows[1]!, maxLane: next.layout.maxLane });
  expect(title(wrapper, 'path[d="M 30 0 L 30 22"]')).toBe("side-sh");
});

it.each([
  { parents: ["shared", "side"], filtered: false, lowerTitle: "side" },
  { parents: ["missing", "side", "shared"], filtered: true, lowerTitle: "side" },
  { parents: ["side", "shared"], filtered: false, lowerTitle: "feature/topic" },
])("labels each stroke when a merge's parents are $parents", ({ parents, filtered, lowerTitle }) => {
  const graph = layoutCommitGraph(
    [
      commit("top", ["mainline", "merge"], ["main"]),
      commit("mainline", ["shared"]),
      commit("merge", parents, ["feature/topic"]),
      commit("side"),
      commit("shared"),
    ],
    { filtered },
  );
  const wrapper = cell(0, { ...graph.rows[2]!, maxLane: graph.maxLane });

  expect(title(wrapper, "circle")).toBe(
    filtered ? "feature/topic — log.hiddenParents:missing" : "feature/topic",
  );
  expect(title(wrapper, 'path[d="M 30 0 L 30 11"]')).toBe("feature/topic");
  expect(title(wrapper, 'path[d="M 30 11 C 30 16.5, 14 16.5, 14 22"]')).toBe("main");
  expect(title(wrapper, 'path[d="M 30 11 L 30 22"]')).toBe(lowerTitle);
});
