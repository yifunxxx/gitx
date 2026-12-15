import { afterEach, expect, it, vi } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import { ref } from "vue";
import CommitGraphCell from "./CommitGraphCell.vue";
import type { GraphJump } from "./longGraphEdges";
vi.mock("vue-i18n", () => ({
  useI18n: () => ({
    t: (key: string, args?: { sha?: string }) => `${key}:${args?.sha ?? ""}`,
    locale: ref("en"),
  }),
}));
const wrappers: VueWrapper[] = [];
afterEach(() => wrappers.splice(0).forEach((w) => w.unmount()));
const down: GraphJump = {
  lane: 1,
  color: 4,
  direction: "down",
  targetSha: "older",
  targetLabel: "old",
  targetSubject: "",
};
const up: GraphJump = {
  lane: 1,
  color: 4,
  direction: "up",
  targetSha: "newer",
  targetLabel: "new",
  targetSubject: "",
};
function cell(jumps = [down], hidden = new Set([1])) {
  const w = mount(CommitGraphCell, {
    props: {
      graph: {
        lane: 0,
        color: 0,
        edges: [
          { fromLane: 1, toLane: 1 },
          { fromLane: 0, toLane: 0 },
        ],
      },
      maxLane: 40,
      edgeColors: [4, 0],
      laneWidth: 14,
      collapsed: { hiddenLanes: hidden, jumps },
    },
  });
  wrappers.push(w);
  return w;
}
it("retains the node and short connections while leaving a gap in a collapsed through lane", () => {
  const w = cell([]);
  expect(w.find('path[d="M 27 0 L 27 22"]').exists()).toBe(false);
  expect(w.find('path[d="M 13 11 L 13 22"]').exists()).toBe(true);
  expect(w.find("circle").exists()).toBe(true);
});
it.each([down, up])("traces the $direction arrow only within the selected span", async (jump) => {
  const w = cell([jump]);
  const arrow = () => w.get("[data-graph-jump] path");
  const trace = { sourceRow: 1, lastRow: 35, endByLane: new Map([[1, 29], [0, 35]]) };
  await w.setProps({ rowIndex: 2, trace });
  expect(arrow().attributes("stroke-width")).toBe("3.5");
  await w.setProps({ rowIndex: 31 });
  expect(arrow().attributes("stroke-width")).toBe("2");
});
it.each([down, up])(
  "provides an arrow to $targetSha without adding a nested keyboard stop",
  async (jump) => {
    const w = cell([jump]),
      arrow = w.get("[data-graph-jump]");
    expect(arrow.text()).toBe(
      `log.graphJump${jump.direction === "down" ? "Down" : "Up"}:${jump.targetLabel}`,
    );
    expect(arrow.get("rect").attributes("width")).toBe("12");
    expect(w.findAll("button,[tabindex]")).toHaveLength(0);
    await arrow.trigger("click");
    expect(w.emitted("jump")).toEqual([[jump]]);
  },
);
it("stops arrow clicks and double-clicks from activating the owning row", async () => {
  const w = cell(),
    click = vi.fn(),
    dblclick = vi.fn();
  w.element.addEventListener("click", click);
  w.element.addEventListener("dblclick", dblclick);
  await w.get("[data-graph-jump]").trigger("click");
  await w.get("[data-graph-jump]").trigger("dblclick");
  expect(click).not.toHaveBeenCalled();
  expect(dblclick).not.toHaveBeenCalled();
  await w.get("circle").trigger("click");
  expect(click).toHaveBeenCalledOnce();
});
it("clips arrows together with the graph and removes old targets on reuse", async () => {
  const w = cell();
  await w.setProps({ viewportLeft: 100, viewportWidth: 50 });
  expect(w.find("[data-graph-jump]").exists()).toBe(false);
  await w.setProps({ viewportLeft: 20, collapsed: { hiddenLanes: new Set([1]), jumps: [up] } });
  expect(w.get("[data-graph-target]").attributes("data-graph-target")).toBe("newer");
  await w.setProps({ collapsed: undefined });
  expect(w.find("[data-graph-jump]").exists()).toBe(false);
  expect(w.find('path[d="M 27 0 L 27 22"]').exists()).toBe(true);
});
