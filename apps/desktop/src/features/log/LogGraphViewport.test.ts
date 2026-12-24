import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { reactive, ref } from "vue";
import LogView from "./LogView.vue";
import CommitGraphCell from "./CommitGraphCell.vue";
import VirtualList from "@/components/common/VirtualList.vue";

const mocks = vi.hoisted(() => ({ log: {} as any }));
vi.mock("@/stores/logStore", () => ({ useLogStore: () => mocks.log }));
vi.mock("@/stores/workspaceStore", () => ({
  useWorkspaceStore: () => ({
    repoPath: "repo",
    repoId: "repo",
    isRepo: true,
    navigationToken: () => 0,
  }),
}));
vi.mock("@/stores/branchesStore", () => ({
  useBranchesStore: () => ({ refs: { local: [], remote: [], tags: [] }, remotes: [] }),
}));
vi.mock("@/stores/compareStore", () => ({ useCompareStore: () => ({ tabs: [] }) }));
vi.mock("@/stores/historyStore", () => ({ useHistoryStore: () => ({}) }));
vi.mock("@/stores/repoAtRevStore", () => ({ useRepoAtRevStore: () => ({}) }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({}) }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => ({}) }));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => ({}) }));
vi.mock("@/stores/settingsStore", () => ({
  useSettingsStore: () => ({
    settings: { git: { logListMode: "flat" } },
    emptySettings: () => ({ git: { logListMode: "flat" } }),
    save: vi.fn(),
  }),
}));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock("vue-i18n", () => ({
  useI18n: () => ({
    t: (key: string, args?: { count: number }) =>
      key === "log.mergeParents" ? `merge:${args?.count}` : key,
    locale: ref("en"),
  }),
}));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn() }));
vi.mock("@/composables/useConfirm", () => ({
  confirmDialog: vi.fn(),
  promptDialog: vi.fn(),
}));

class Observer {
  static instances: Observer[] = [];
  width = 600;
  disconnect = vi.fn();
  constructor(private callback: () => void) {
    Observer.instances.push(this);
  }
  observe(element: HTMLElement) {
    Object.defineProperty(element, "clientWidth", { configurable: true, get: () => this.width });
    this.callback();
  }
  resize(width: number) {
    this.width = width;
    this.callback();
  }
}

const commit = (sha: string, parents: string[] = []) => ({
  sha,
  shortSha: sha,
  parents,
  refs: [],
  subject: sha,
  author: "Author",
  authorTime: 0,
  graph: { lane: 0, color: 0, edges: [] },
});
let wrapper: ReturnType<typeof shallowMount>;
beforeEach(async () => {
  Observer.instances = [];
  vi.stubGlobal("ResizeObserver", Observer);
  const parents = Array.from({ length: 40 }, (_, i) => `side-${i}`);
  mocks.log = reactive({
    commits: [commit("merge", parents), ...parents.map((p) => commit(p, ["root"])), commit("root")],
    selectedSha: "merge",
    selectedShas: ["merge"],
    filters: {},
    changedFiles: [],
    activeFilterChips: [],
    compactRefs: true,
    showTagNames: true,
    load: vi.fn(),
    loadMore: vi.fn(),
  });
  wrapper = shallowMount(LogView, {
    global: {
      stubs: {
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        VirtualList: {
          props: ["items"],
          template:
            '<div><div v-for="(item, index) in items" :key="item.sha"><slot :item="item" :index="index" /></div></div>',
        },
      },
    },
  });
  await flushPromises();
});
afterEach(() => {
  wrapper.unmount();
  vi.unstubAllGlobals();
});

function slider() {
  return wrapper.get('input[type="range"]');
}
function offset() {
  return Number((slider().element as HTMLInputElement).value);
}
function graphWidth() {
  const header = wrapper
    .findAll("div[style]")
    .find((node) => node.attributes("style")?.includes("grid-template-columns"))!;
  return parseFloat((header.element as HTMLElement).style.gridTemplateColumns);
}

it("traces only the current commit's direct parents across joins and reused lanes", async () => {
  const trace = (sha: string) =>
    wrapper.get(`[data-commit-sha="${sha}"]`).getComponent(CommitGraphCell).props("trace");
  mocks.log.commits = [
    commit("tip", ["merge", "side"]),
    commit("merge", ["main", "side", "side", "other"]),
    commit("main", ["root"]),
    commit("side", ["root"]),
    commit("other", ["root"]),
    commit("root"),
  ];
  await vi.waitFor(() => expect(wrapper.findAllComponents(CommitGraphCell)).toHaveLength(6));
  expect(trace("tip")).toBeUndefined();
  expect(trace("merge")?.endByLane).toEqual(new Map([[0, 2], [1, 3], [2, 4]]));
  expect(trace("other")).toBe(trace("merge"));
  expect(trace("root")).toBeUndefined();
  mocks.log.selectedShas = ["merge", "side"];
  mocks.log.selectedSha = "side";
  await flushPromises();
  expect(trace("merge")).toBeUndefined();
  expect(trace("side")?.endByLane).toEqual(new Map([[0, 5]]));
  mocks.log.selectedSha = null;
  await flushPromises();
  expect(trace("root")).toBeUndefined();
});

it("follows the rendered parents across page completion, filtering and first-parent mode", async () => {
  const merge = commit("merge", ["absent", "side"]);
  const trace = () => wrapper.get('[data-commit-sha="merge"]').getComponent(CommitGraphCell).props("trace");
  mocks.log.commits = [merge, commit("side")];
  await vi.waitFor(() => expect(wrapper.findAllComponents(CommitGraphCell)).toHaveLength(2));
  expect(trace()?.endByLane).toEqual(new Map([[0, Infinity], [1, 1]]));
  mocks.log.filters = { text: "filtered" };
  await vi.waitFor(() => expect(trace()?.endByLane).toEqual(new Map([[0, 1]])));
  mocks.log.filters = { firstParent: true };
  mocks.log.commits = [merge, commit("side"), commit("absent")];
  await vi.waitFor(() => expect(trace()?.endByLane).toEqual(new Map([[0, 2]])));
  mocks.log.filters = { firstParent: true, text: "filtered" };
  mocks.log.commits = [merge, commit("side")];
  await vi.waitFor(() => expect(trace()).toBeUndefined());
});

it("identifies a merge by distinct parents, not by the visible lanes", async () => {
  const merge = () => wrapper.get('[data-commit-sha="merge"]');
  const graph = () => merge().getComponent(CommitGraphCell);
  expect(graph().props("mergeLabel")).toBe("merge:40");
  expect(merge().attributes("aria-description")).toContain("merge:40");
  expect(wrapper.get('[data-commit-sha="side-0"]').attributes("aria-description")).not.toContain(
    "merge:",
  );
  mocks.log.filters = { firstParent: true };
  await vi.waitFor(() => expect(graph().props("graph").edges).toHaveLength(1));
  expect(graph().props("mergeLabel")).toBe("merge:40");
  mocks.log.commits = [commit("merge", ["root", "root"]), commit("root")];
  await vi.waitFor(() => expect(graph().props("mergeLabel")).toBeUndefined());
  expect(merge().attributes("aria-description")).not.toContain("merge:");
});

it("keeps a forty-branch graph bounded and pans all rows together", async () => {
  expect(graphWidth()).toBeLessThanOrEqual(600 * 0.35);
  const maximum = Number(slider().attributes("max"));
  expect(maximum).toBeGreaterThan(0);
  await slider().setValue(maximum);
  expect(
    wrapper
      .findAllComponents(CommitGraphCell)
      .every((cell) => cell.attributes("style")?.includes(`translateX(-${maximum}px)`)),
  ).toBe(true);
});

it("reveals a selected offscreen node after panning and resizing", async () => {
  mocks.log.selectedSha = "side-39";
  await flushPromises();
  const cell = wrapper.findAllComponents(CommitGraphCell)[40]!;
  const nodeX = 6 + (cell.props("graph").lane + 0.5) * (cell.props("laneWidth") ?? 16);
  expect(offset()).toBeGreaterThan(0);
  expect(nodeX - offset()).toBeGreaterThanOrEqual(8);
  expect(nodeX - offset()).toBeLessThanOrEqual(graphWidth() - 8);
  Observer.instances[0]!.resize(1000);
  await flushPromises();
  expect(nodeX - offset()).toBeLessThanOrEqual(graphWidth() - 8);
  mocks.log.selectedSha = "merge";
  await flushPromises();
  expect(offset()).toBeLessThanOrEqual(5);
});

it("moves column headings with horizontal list scrolling", async () => {
  wrapper.findComponent(VirtualList).vm.$emit("scroll", {
    target: { scrollLeft: 75, scrollHeight: 1000, scrollTop: 0, clientHeight: 400 },
  });
  await flushPromises();
  expect(
    wrapper.findAll("div[style]").some((node) => {
      const style = (node.element as HTMLElement).style;
      return style.gridTemplateColumns && style.transform === "translateX(-75px)";
    }),
  ).toBe(true);
});

it("disconnects size observers when results disappear and on unmount", async () => {
  const commits = mocks.log.commits;
  mocks.log.commits = [];
  await flushPromises();
  expect(Observer.instances[0]!.disconnect).toHaveBeenCalledOnce();
  mocks.log.commits = commits;
  await flushPromises();
  expect(Observer.instances).toHaveLength(2);
  wrapper.unmount();
  expect(Observer.instances[1]!.disconnect).toHaveBeenCalledOnce();
});

it("shares the graph viewport with every cell during pan, resize and selected-node reveal", async () => {
  const assertViewport = () => {
    const cells = wrapper.findAllComponents(CommitGraphCell);
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) {
      expect(cell.props("viewportLeft")).toBe(offset());
      expect(cell.props("viewportWidth")).toBe(graphWidth());
    }
  };
  assertViewport();
  await slider().setValue("200");
  assertViewport();
  Observer.instances[0]!.resize(800);
  await flushPromises();
  assertViewport();
  mocks.log.selectedSha = "side-39";
  await flushPromises();
  assertViewport();
  const selected = wrapper.findAllComponents(CommitGraphCell)[40]!;
  const nodeX = 6 + (selected.props("graph").lane + 0.5) * 14;
  const viewportLeft = selected.props("viewportLeft")!;
  const viewportWidth = selected.props("viewportWidth")!;
  expect(nodeX).toBeGreaterThanOrEqual(viewportLeft);
  expect(nodeX).toBeLessThanOrEqual(viewportLeft + viewportWidth);
  const beforeListScroll = offset();
  wrapper.findComponent(VirtualList).vm.$emit("scroll", {
    target: { scrollLeft: 75, scrollHeight: 1000, scrollTop: 0, clientHeight: 400 },
  });
  await flushPromises();
  assertViewport();
  expect(offset()).toBe(beforeListScroll);
});

it("recovers the left parent lane on selection and re-click, without fighting manual pan", async () => {
  await slider().setValue("100");
  mocks.log.selectedSha = "side-10";
  await flushPromises();
  expect(offset()).toBe(5); // root at x=13, with 8px padding
  await slider().setValue("90");
  mocks.log.commits = [...mocks.log.commits, commit("another")];
  await vi.waitFor(() => expect(wrapper.find('[data-commit-sha="another"]').exists()).toBe(true));
  expect(offset()).toBe(90);
  mocks.log.select = vi.fn();
  await wrapper.get('[data-commit-sha="side-10"]').trigger("click");
  expect(offset()).toBe(5);
});

it("shows both merge parents when they fit and moves only as far as needed", async () => {
  const commits = mocks.log.commits.slice();
  commits[11] = commit("side-10", ["side-8-target", "side-20"]);
  commits[9] = commit("side-8", ["side-8-target"]);
  mocks.log.commits = commits;
  await vi.waitFor(() =>
    expect(wrapper.findAllComponents(CommitGraphCell)[11]!.props("graph").edges.at(-1)?.toLane).toBe(
      20,
    ),
  );
  mocks.log.selectedSha = "side-10";
  await flushPromises();
  expect(offset()).toBe(13 + 20 * 14 + 8 - graphWidth());
  await slider().setValue("110");
  mocks.log.selectedSha = "side-39";
  await flushPromises();
  expect(offset()).toBe(13 + 39 * 14 + 8 - graphWidth());
  Observer.instances[0]!.resize(1800);
  await flushPromises();
  expect(wrapper.find('input[type="range"]').exists()).toBe(false);
});

it("reveals the parent on resize as soon as the full span fits", async () => {
  mocks.log.selectedSha = "side-20";
  await flushPromises();
  expect(offset()).toBeGreaterThan(5);
  Observer.instances[0]!.resize(1000);
  await flushPromises();
  expect(offset()).toBe(5);
});

it("identifies just the primary selection even on a root or a filtered merge", async () => {
  const row = (sha: string) => wrapper.get(`[data-commit-sha="${sha}"]`);
  const primary = () => wrapper.findAll('[aria-current="true"]').map((item) => item.attributes("data-commit-sha"));
  mocks.log.selectedShas = ["merge", "root"];
  mocks.log.selectedSha = "root";
  await flushPromises();
  expect(primary()).toEqual(["root"]);
  expect(row("root").getComponent(CommitGraphCell).props("current")).toBe(true);
  expect(row("merge").getComponent(CommitGraphCell).props("current")).toBe(false);
  expect(row("merge").attributes("aria-selected")).toBe("true");
  mocks.log.filters = { text: "filtered" };
  mocks.log.commits = [commit("merge", ["absent", "other"]), commit("root")];
  mocks.log.selectedSha = "merge";
  await vi.waitFor(() => expect(wrapper.findAllComponents(CommitGraphCell)).toHaveLength(2));
  expect(primary()).toEqual(["merge"]);
  expect(row("merge").getComponent(CommitGraphCell).props("current")).toBe(true);
  expect(row("merge").getComponent(CommitGraphCell).props("trace")).toBeUndefined();
  mocks.log.selectedSha = null;
  mocks.log.selectedShas = [];
  await flushPromises();
  expect(primary()).toEqual([]);
});
