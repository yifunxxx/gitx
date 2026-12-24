import { afterEach, expect, it, vi } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import { ref } from "vue";
import CommitGraphCell from "./CommitGraphCell.vue";

vi.mock("vue-i18n", () => ({
  useI18n: () => ({
    t: (key: string, args?: { parents?: string }) => `${key}:${args?.parents ?? ""}`,
    locale: ref("en"),
  }),
}));

const wrappers: VueWrapper[] = [];
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));
const straight = (lane: number) => ({ fromLane: lane, toLane: lane });
const wideProps = () => ({
  graph: { lane: 0, color: 3, edges: Array.from({ length: 128 }, (_, lane) => straight(lane)) },
  edgeColors: Array.from({ length: 128 }, (_, lane) => lane % 12),
  maxLane: 127,
  laneWidth: 14,
});
function cell(props: Record<string, unknown> = {}) {
  const wrapper = mount(CommitGraphCell, { props: { ...wideProps(), ...props } });
  wrappers.push(wrapper);
  return wrapper;
}
const drawings = (wrapper: VueWrapper) =>
  wrapper.findAll("g > path").map((path) => ({
    d: path.attributes("d"),
    stroke: path.attributes("stroke"),
  }));

it("emphasizes only the outgoing strokes, then their spines and incoming endpoints", async () => {
  const trace = { sourceRow: 2, lastRow: 5, endByLane: new Map([[0, 3], [2, 5]]) };
  const wrapper = cell({
    trace,
    rowIndex: 2,
    incoming: true,
    graph: { lane: 0, color: 0, edges: [straight(1), straight(2), straight(0), { fromLane: 0, toLane: 2 }] },
  });
  const widths = () => wrapper.findAll("g > path").map((p) => p.attributes("stroke-width") ?? "2");
  expect(widths()).toEqual(["2", "2", "3.5", "3.5", "2"]);
  await wrapper.setProps({ rowIndex: 3 });
  expect(widths()).toEqual(["2", "3.5", "2", "2", "3.5"]);
  await wrapper.setProps({ rowIndex: 4 });
  expect(widths()).toEqual(["2", "3.5", "2", "2", "2"]);
  await wrapper.setProps({ rowIndex: 5, graph: { lane: 2, color: 2, edges: [straight(0), straight(2)] } });
  expect(widths()).toEqual(["2", "2", "3.5"]);
  await wrapper.setProps({ trace: undefined });
  expect(widths()).toEqual(["2", "2", "2"]);
});

it.each([[0, 2], [2, 0]])("paints a traced spine above a crossing from %i to %i", async (fromLane, toLane) => {
  const wrapper = cell({
    rowIndex: 1,
    graph: { lane: fromLane, color: 0, edges: [straight(1), { fromLane, toLane }] },
    edgeColors: [3, 6],
    laneLabels: { 1: "selected branch", [toLane]: "other branch" },
  });
  const original = drawings(wrapper);
  const spine = wrapper.get("path").element;
  await wrapper.setProps({ trace: { sourceRow: 0, lastRow: 3, endByLane: new Map([[1, 3]]) } });
  expect(drawings(wrapper)).toEqual([...original].reverse());
  expect(wrapper.findAll("path").at(-1)!.element).toBe(spine);
  expect(spine.querySelector("title")?.textContent).toBe("selected branch");
  await wrapper.setProps({ viewportLeft: 24, viewportWidth: 6 });
  expect(drawings(wrapper)).toEqual([...original].reverse());
  await wrapper.setProps({ trace: undefined });
  expect(drawings(wrapper)).toEqual(original);
});

it("keeps the normal paint order at a shared lane endpoint", () => {
  const wrapper = cell({
    rowIndex: 1,
    trace: { sourceRow: 0, lastRow: 3, endByLane: new Map([[2, 3]]) },
    graph: { lane: 0, color: 0, edges: [straight(2), { fromLane: 0, toLane: 2 }] },
  });
  expect(wrapper.get("path").attributes("stroke-width")).toBe("3.5");
});

it("marks a merge even with no visible parent lines and clears the ring on reuse", async () => {
  const wrapper = cell({
    graph: { lane: 2, color: 7, edges: [straight(0)] },
    nodeLabel: "main",
    mergeLabel: "Merge (2 parents)",
    hiddenParents: ["123456789", "abcdef012"],
  });
  const node = wrapper.get("circle");
  expect(node.attributes("stroke")).toBe("rgb(var(--graph-lane-7))");
  expect(node.attributes("fill")).toBe("var(--color-background)");
  expect(node.get("title").text()).toBe(
    "main — Merge (2 parents) — log.hiddenParents:1234567, abcdef0",
  );
  expect(wrapper.get("svg").attributes("aria-description")).toContain("Merge (2 parents)");
  expect(wrapper.get("path[stroke-dasharray]").attributes("d")).toBe("M 41 16 L 41 21");
  expect(wrapper.findAll("path")).toHaveLength(2);
  await wrapper.setProps({ mergeLabel: undefined, hiddenParents: [], nodeLabel: "other" });
  expect(node.attributes("fill")).toBe("rgb(var(--graph-lane-7))");
  expect(node.attributes("stroke")).toBeUndefined();
  expect(node.get("title").text()).toBe("other");
  expect(wrapper.get("svg").attributes("aria-description")).toBeUndefined();
});

it("keeps the full graph for callers without a viewport", () => {
  const wrapper = cell();
  expect(wrapper.findAll("path")).toHaveLength(128);
  expect(wrapper.find("svg").attributes("width")).toBe("1804");
  expect(wrapper.find("svg").attributes("viewBox")).toBe("0 0 1804 22");
});

it.each([
  { viewportLeft: 0 },
  { viewportWidth: 210 },
  { viewportLeft: Number.NaN, viewportWidth: 210 },
  { viewportLeft: Number.POSITIVE_INFINITY, viewportWidth: 210 },
  { viewportLeft: 0, viewportWidth: Number.NaN },
  { viewportLeft: 0, viewportWidth: Number.POSITIVE_INFINITY },
  { viewportLeft: 0, viewportWidth: 0 },
  { viewportLeft: 0, viewportWidth: -1 },
])("keeps all paths for incomplete or unusable viewport %j", (viewport) => {
  expect(cell(viewport).findAll("path")).toHaveLength(128);
});

it("renders only intersecting straight lanes while panning left, middle and right", async () => {
  const wrapper = cell({ viewportLeft: 0, viewportWidth: 210 });
  expect(wrapper.findAll("path")).toHaveLength(15);
  await wrapper.setProps({ viewportLeft: 700 });
  expect(wrapper.findAll("path")).toHaveLength(16);
  expect(drawings(wrapper)[0]!.d).toBe("M 699 0 L 699 22");
  await wrapper.setProps({ viewportLeft: 1594 });
  expect(wrapper.findAll("path")).toHaveLength(15);
  expect(drawings(wrapper).at(-1)!.d).toBe("M 1791 0 L 1791 22");
  // The outer clip and transform retain the original coordinate space.
  expect(wrapper.find("svg").attributes("width")).toBe("1804");
  expect(wrapper.find("svg").attributes("viewBox")).toBe("0 0 1804 22");
});

it.each([
  { left: 15, width: 10, count: 1 },
  { left: 15.001, width: 10, count: 0 },
  { left: 0, width: 11, count: 1 },
  { left: 0, width: 10.999, count: 0 },
])("keeps a conservative 2px stroke margin at $left / $width", ({ left, width, count }) => {
  const wrapper = cell({
    graph: { lane: 1, color: 0, edges: [straight(0)] },
    viewportLeft: left,
    viewportWidth: width,
  });
  expect(wrapper.findAll("path")).toHaveLength(count);
});

it("retains forward and reverse crossing curves when neither endpoint is visible", () => {
  const props = {
    graph: {
      lane: 30,
      color: 3,
      edges: [
        { fromLane: 0, toLane: 100 },
        { fromLane: 100, toLane: 0 },
        { fromLane: 0, toLane: 5 },
        { fromLane: 90, toLane: 100 },
        straight(30),
      ],
    },
    edgeColors: [8, 9, 10, 11, 2],
  };
  const full = drawings(cell(props));
  const clipped = drawings(cell({ ...props, viewportLeft: 400, viewportWidth: 200 }));
  expect(clipped).toEqual([full[0], full[1], full[4]]);
  expect(clipped[0]!.d).toBe("M 13 11 C 13 16.5, 1413 16.5, 1413 22");
  expect(clipped[1]!.d).toBe("M 1413 11 C 1413 16.5, 13 16.5, 13 22");
});

it("preserves overlapping path elements when panning and resizing", async () => {
  const wrapper = cell({ viewportLeft: 0, viewportWidth: 42 });
  const original = new Map(
    wrapper.findAll("path").map((path) => [path.attributes("d"), path.element]),
  );
  expect(original.size).toBe(3);
  await wrapper.setProps({ viewportLeft: 28 });
  for (const d of ["M 27 0 L 27 22", "M 41 0 L 41 22"]) {
    expect(wrapper.findAll("path").find((path) => path.attributes("d") === d)!.element).toBe(
      original.get(d),
    );
  }
  expect(wrapper.findAll("path")).toHaveLength(4);
  const overlap = wrapper
    .findAll("path")
    .find((path) => path.attributes("d") === "M 41 0 L 41 22")!.element;
  await wrapper.setProps({ viewportLeft: 0, viewportWidth: 84 });
  expect(wrapper.findAll("path")).toHaveLength(6);
  expect(
    wrapper.findAll("path").find((path) => path.attributes("d") === "M 41 0 L 41 22")!.element,
  ).toBe(overlap);
});

it("preserves through-lane deduplication and original edge colors after filtering", () => {
  const props = {
    graph: {
      lane: 0,
      color: 11,
      edges: [straight(80), straight(1), straight(1), straight(2), straight(0)],
    },
    edgeColors: [9, 3, 7],
  };
  const paths = drawings(cell({ ...props, viewportLeft: 20, viewportWidth: 30 }));
  expect(paths).toEqual([
    { d: "M 27 0 L 27 22", stroke: "rgb(var(--graph-lane-3))" },
    { d: "M 41 0 L 41 22", stroke: "rgb(var(--graph-lane-11))" },
  ]);
});

it("refreshes visible paths, colors and the node when a recycled cell receives another row", async () => {
  const wrapper = cell({ viewportLeft: 20, viewportWidth: 30 });
  expect(drawings(wrapper).map((path) => path.d)).toEqual(["M 27 0 L 27 22", "M 41 0 L 41 22"]);
  await wrapper.setProps({
    graph: {
      lane: 2,
      color: 9,
      edges: [straight(80), { fromLane: 0, toLane: 4 }, straight(2)],
    },
    edgeColors: [1, 7, 8],
  });
  expect(drawings(wrapper)).toEqual([
    { d: "M 13 11 C 13 16.5, 69 16.5, 69 22", stroke: "rgb(var(--graph-lane-7))" },
    { d: "M 41 11 L 41 22", stroke: "rgb(var(--graph-lane-8))" },
  ]);
  expect(wrapper.find("circle").attributes("cx")).toBe("41");
  expect(wrapper.find("circle").attributes("fill")).toBe("rgb(var(--graph-lane-9))");
});

it("keeps the node, incoming line, hidden-parent hint and accessible title outside the viewport", () => {
  const props = {
    ...wideProps(),
    graph: { ...wideProps().graph, lane: 80 },
    incoming: true,
    hiddenParents: ["123456789abcdef", "abcdef0123456789"],
    nodeLabel: "feature/main",
    laneLabels: { 80: "inherited label" },
  };
  const full = cell(props);
  const clipped = cell({ ...props, viewportLeft: 0, viewportWidth: 210 });
  expect(clipped.findAll("path")).toHaveLength(17);
  expect(clipped.find("circle").attributes()).toEqual(full.find("circle").attributes());
  expect(drawings(clipped).slice(-2)).toEqual(drawings(full).slice(-2));
  expect(clipped.find('[stroke-dasharray="2 2"]').text()).toBe(
    "log.hiddenParents:1234567, abcdef0",
  );
  expect(clipped.find("svg").attributes("aria-label")).toBe("feature/main");
  // Hidden ordinary strokes need no DOM or tooltip. The node, incoming spine
  // and hidden-parent hint retain their own descriptions outside the viewport.
  for (const selector of ["svg > title", "circle > title"]) {
    expect(clipped.get(selector).text()).toBe(full.get(selector).text());
  }
  expect(
    clipped
      .findAll("g > path")
      .slice(-2)
      .map((path) => path.text()),
  ).toEqual(
    full
      .findAll("g > path")
      .slice(-2)
      .map((path) => path.text()),
  );
});

it("uses the configured lane width and row height without changing visible path geometry", () => {
  const wrapper = cell({
    graph: { lane: 0, color: 0, edges: [straight(0), straight(1), straight(2)] },
    laneWidth: 20,
    rowHeight: 30,
    viewportLeft: 40,
    viewportWidth: 20,
  });
  expect(drawings(wrapper)).toEqual([{ d: "M 56 0 L 56 30", stroke: "rgb(var(--graph-lane-2))" }]);
  expect(wrapper.find("circle").attributes("cy")).toBe("15");
});

it("separates hidden parents from a retained parent line and describes them on the graph", () => {
  const props = {
    graph: { lane: 0, color: 0, edges: [straight(0)] },
    edgeColors: [0],
    maxLane: 0,
    hiddenParents: ["123456789abcdef", "abcdef0123456789"],
    nodeLabel: "feature",
  };
  const wrapper = cell(props);
  const normal = cell({ ...props, hiddenParents: [] });
  expect(wrapper.find("circle").attributes()).toEqual(normal.find("circle").attributes());
  expect(drawings(wrapper)[0]).toEqual(drawings(normal)[0]);
  expect(wrapper.find("svg").attributes("width")).toBe("26");
  expect(wrapper.find('[stroke-dasharray="2 2"]').attributes("d")).not.toBe(
    "M 13 15 L 13 19",
  );
  expect(wrapper.find("svg").attributes("aria-label")).toBe("feature");
  expect(wrapper.find("svg").attributes("aria-description")).toBe(
    "log.hiddenParents:1234567, abcdef0",
  );
  expect(wrapper.find("svg > title").text()).toBe(
    "feature — log.hiddenParents:1234567, abcdef0",
  );
});

it("keeps a vertical hidden endpoint when no visible parent leaves the node", () => {
  const wrapper = cell({
    graph: { lane: 0, color: 0, edges: [straight(1)] },
    hiddenParents: ["123456789abcdef"],
  });
  expect(wrapper.find('[stroke-dasharray="2 2"]').attributes("d")).toBe("M 13 15 L 13 19");
  expect(wrapper.find("svg").attributes("aria-description")).toBe("log.hiddenParents:1234567");
});

it("updates a recycled cell's hidden-parent description and removes it when fully connected", async () => {
  const wrapper = cell({ hiddenParents: ["123456789abcdef"], nodeLabel: "first" });
  await wrapper.setProps({ hiddenParents: ["abcdef0123456789"], nodeLabel: "second" });
  expect(wrapper.find("svg > title").text()).toBe("second — log.hiddenParents:abcdef0");
  expect(wrapper.find("svg").attributes("aria-description")).toBe("log.hiddenParents:abcdef0");
  await wrapper.setProps({ hiddenParents: [] });
  expect(wrapper.find('[stroke-dasharray="2 2"]').exists()).toBe(false);
  expect(wrapper.find("svg").attributes("aria-description")).toBeUndefined();
  expect(wrapper.find("svg > title").text()).toBe("second");
});

it("keeps the current node distinct without a parent line and clears the marker on reuse", async () => {
  const wrapper = cell({
    current: true,
    graph: { lane: 1, color: 2, edges: [] },
    rowIndex: 4,
    nodeLabel: "tip",
  });
  const marker = wrapper.get("[data-current-node]");
  expect(marker.attributes("cx")).toBe("27");
  expect(marker.attributes("pointer-events")).toBe("none");
  expect(wrapper.get("circle > title").text()).toBe("tip");
  await wrapper.setProps({ mergeLabel: "merge", hiddenParents: ["missing"] });
  expect(wrapper.get("circle").attributes("fill")).toBe("var(--color-background)");
  expect(wrapper.find("path[stroke-dasharray]").exists()).toBe(true);
  expect(wrapper.findAll("[data-current-node]")).toHaveLength(1);
  await wrapper.setProps({ current: false });
  expect(wrapper.find("[data-current-node]").exists()).toBe(false);
});

it("enlarges only the direct parent endpoint on the correct lane", async () => {
  const wrapper = cell({
    rowIndex: 3,
    trace: { sourceRow: 0, lastRow: 4, endByLane: new Map([[1, 3], [2, 4]]) },
    graph: { lane: 1, color: 2, edges: [] },
    incoming: true,
  });
  const node = wrapper.get("circle");
  expect(node.attributes("r")).toBe("4.5");
  expect(node.attributes("fill")).toBe("rgb(var(--graph-lane-2))");
  await wrapper.setProps({ mergeLabel: "merge" });
  expect(node.attributes("r")).toBe("4.5");
  expect(node.attributes("fill")).toBe("var(--color-background)");
  await wrapper.setProps({ rowIndex: 4 });
  expect(node.attributes("r")).toBe("4");
  await wrapper.setProps({ rowIndex: 3, trace: undefined, mergeLabel: undefined });
  expect(node.attributes("r")).toBe("3.5");
});
