import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, shallowMount, type VueWrapper } from "@vue/test-utils";
import { createPinia, disposePinia, getActivePinia, setActivePinia } from "pinia";
import { nextTick, reactive, ref } from "vue";
import { useLogStore } from "@/stores/logStore";
import VirtualList from "@/components/common/VirtualList.vue";
import CommitGraphCell from "./CommitGraphCell.vue";
import GraphConnectionsMenu from "./GraphConnectionsMenu.vue";
import LogView from "./LogView.vue";
import type { GraphJump } from "./longGraphEdges";

const m = vi.hoisted(() => ({
  workspace: {} as any,
  settings: {} as any,
  backend: {
    logCommitDetails: vi.fn(),
    logChangedFiles: vi.fn(),
    logLocate: vi.fn(),
    logQuery: vi.fn(),
  },
  toast: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m.backend }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => m.workspace }));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => m.settings }));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => ({ remotes: [] }) }));
vi.mock("@/stores/compareStore", () => ({ useCompareStore: () => ({ tabs: [] }) }));
vi.mock("@/stores/historyStore", () => ({ useHistoryStore: () => ({}) }));
vi.mock("@/stores/repoAtRevStore", () => ({ useRepoAtRevStore: () => ({}) }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({}) }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => ({}) }));
vi.mock("@/stores/rewriteStore", () => ({
  useRewriteStore: () => ({ busy: false, repositoryToken: () => 1 }),
}));
vi.mock("@/composables/useConfirm", () => ({ confirmDialog: vi.fn(), promptDialog: vi.fn() }));
vi.mock("@/composables/useDialog", () => ({ openDialog: vi.fn() }));
vi.mock("@/composables/useToast", () => ({ toast: m.toast }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock("vue-i18n", () => ({
  useI18n: () => ({
    t: (key: string, args?: { sha?: string }) => (args?.sha ? `${key}:${args.sha}` : key),
    locale: ref("en"),
  }),
}));
const c = (sha: string, parents: string[] = []) => ({
  sha,
  shortSha: sha,
  subject: sha,
  parents,
  refs: [],
  author: "QA",
  authorEmail: "qa@example.invalid",
  authorTime: 1,
  graph: { lane: 0, color: 0, edges: [] },
});
const history = () => [
  c("merge", ["a0", "side"]),
  ...Array.from({ length: 80 }, (_, i) => c(`a${i}`, [i < 79 ? `a${i + 1}` : "root"])),
  c("side", ["root"]),
  c("root"),
];
let wrapper: VueWrapper,
  frames: Map<number, FrameRequestCallback>,
  frameId = 0,
  port: HTMLElement;
const log = () => useLogStore();
const row = (sha: string) => wrapper.get<HTMLElement>(`[data-commit-sha="${sha}"]`);
async function render() {
  await nextTick();
  const work = [...frames.values()];
  frames.clear();
  work.forEach((f) => f(0));
  await flushPromises();
}
function key(el: Element, name: string, options: KeyboardEventInit = {}) {
  el.dispatchEvent(
    new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options }),
  );
}
async function create(commits = history()) {
  log().commits = commits;
  await log().select("merge");
  wrapper = shallowMount(LogView, {
    attachTo: document.body,
    global: {
      stubs: {
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        Tip: { template: "<span><slot /></span>" },
        Button: { template: "<button><slot /></button>" },
        VirtualList: false,
        CommitGraphCell: false,
        ContextMenuSurface: false,
        GraphConnectionsMenu: false,
        Teleport: false,
      },
    },
  });
  await render();
  port = (wrapper.findComponent(VirtualList).vm as unknown as { el: HTMLElement }).el;
  Object.defineProperty(port, "clientHeight", { configurable: true, value: 220 });
  row("a0").element.focus();
}
function capturedArrow() {
  const cell = row("a0").findComponent(CommitGraphCell);
  const jump = cell.props("collapsed")!.jumps[0]!;
  const handler = cell.vm.$.vnode.props!.onJump as (jump: GraphJump) => void;
  return () => handler(jump);
}
beforeEach(() => {
  vi.resetAllMocks();
  setActivePinia(createPinia());
  frames = new Map();
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => {
    frames.set(++frameId, f);
    return frameId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  m.workspace = reactive({
    repoPath: "A",
    repoId: "A",
    isRepo: true,
    generation: 1,
    navigationToken() {
      return this.generation;
    },
  });
  m.settings = reactive({ settings: { git: { logListMode: "flat" } } });
  m.backend.logCommitDetails.mockImplementation(async ({ sha }) => ({
    ...(log().commits.find((commit) => commit.sha === sha) ?? c(sha)),
    body: "",
  }));
  m.backend.logChangedFiles.mockResolvedValue([]);
  vi.spyOn(log(), "load").mockResolvedValue();
});

const denseHistory = () => [
  c("merge", ["a0", ...Array.from({ length: 40 }, (_, i) => `side${i}`)]),
  ...Array.from({ length: 80 }, (_, i) => c(`a${i}`, [i < 79 ? `a${i + 1}` : "root"])),
  ...Array.from({ length: 40 }, (_, i) => c(`side${i}`, ["root"])),
  c("root"),
];
async function openDenseMenu() {
  await create(denseHistory());
  await log().select("a0");
  row("a0").element.focus();
  key(row("a0").element, "F10", { shiftKey: true });
  await render();
}

it("groups dense connections into one parent command while keeping ordinary commands adjacent", async () => {
  await openDenseMenu();
  const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
  const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items[1]!.getAttribute("aria-haspopup")).toBe("menu");
  expect(items[1]!.textContent).toContain("log.graphFollowConnections");
  expect(items[2]!.textContent).toContain("actions.cherryPick");
  expect(menu.querySelectorAll('[role="menuitem"]')).toHaveLength(15);
});

it("navigates a dense connection with Right and Enter, closing both menus", async () => {
  await openDenseMenu();
  key(document.activeElement!, "ArrowDown");
  key(document.activeElement!, "ArrowRight");
  await render();
  expect(document.querySelectorAll('[role="menu"]')).toHaveLength(2);
  expect(document.activeElement?.textContent).toContain("log.graphJumpDown:side0");
  key(document.activeElement!, "Enter");
  await render();
  expect(log().selectedSha).toBe("side0");
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).toBe(row("side0").element);
});

it("identifies every connection by its own commit subject without changing its mouse target", async () => {
  const commits = denseHistory();
  for (const c of commits) c.subject = "Subject for " + c.sha;
  await create(commits);
  await row("a0").trigger("contextmenu");
  await render();
  document.querySelector<HTMLButtonElement>('[aria-haspopup="menu"][role="menuitem"]')!.click();
  await render();
  const choices = document.querySelectorAll<HTMLElement>('[role="menu"]')[1]!.querySelectorAll<HTMLButtonElement>("button");
  const last = choices[choices.length - 1]!;
  expect(last.textContent).toContain("Subject for side39");
  expect(last.title).toContain("side39");
  expect(last.title).toContain("Subject for side39");
  last.click();
  await render();
  expect(log().selectedSha).toBe("side39");
});

it("names the actual destination on the collapsed arrow and its reverse arrow", async () => {
  const commits = history();
  commits.find((commit) => commit.sha === "side")!.subject = "Older target";
  commits[0]!.subject = "Newer merge";
  await create(commits);
  const down = row("a0").get('[data-graph-target="side"]');
  expect(down.get("title").text()).toBe("log.graphJumpDown:side\nOlder target");
  await down.trigger("click");
  await render();
  expect(log().selectedSha).toBe("side");
  const up = row("a79").get('[data-graph-target="merge"]');
  expect(up.get("title").text()).toBe("log.graphJumpUp:merge\nNewer merge");
});

it.each(["ctrlKey", "metaKey", "shiftKey"])("selects the owning row on %s-click over a connection", async (modifier) => {
  await create();
  await row("a0").get('[data-graph-target="side"] rect').trigger("click", { [modifier]: true });
  await render();
  expect(log().selectedSha).toBe("a0");
  expect(log().selectedShas).toEqual(["merge", "a0"]);
  expect(m.backend.logCommitDetails.mock.calls.some(([request]) => request.sha === "side")).toBe(false);
});

it("returns from the connection submenu to its trigger then to the original row", async () => {
  await openDenseMenu();
  key(document.activeElement!, "ArrowDown");
  const trigger = document.activeElement;
  key(trigger!, "ArrowRight");
  await render();
  expect(document.querySelectorAll('[role="menu"]')).toHaveLength(2);
  key(document.activeElement!, "Escape");
  await render();
  expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1);
  expect(document.activeElement).toBe(trigger);
  key(document.activeElement!, "Escape");
  await render();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).toBe(row("a0").element);
  expect(log().selectedSha).toBe("a0");
});

it.each(["replace", "filter", "repo", "full-lines"])(
  "rejects a captured submenu selection after %s",
  async (change) => {
    await openDenseMenu();
    key(document.activeElement!, "ArrowDown");
    key(document.activeElement!, "ArrowRight");
    await render();
    const component = wrapper.findComponent(GraphConnectionsMenu);
    const action = component.props("actions")[0]!;
    const select = component.vm.$.vnode.props!.onSelect as (selected: typeof action) => void;
    if (change === "replace") log().commits = [...log().commits];
    else if (change === "filter") log().filters.text = "new filter";
    else if (change === "repo") m.workspace.repoPath = "B";
    else log().showLongEdges = true;
    await render();
    const selection = log().selectedSha;
    select(action);
    await render();
    expect(log().selectedSha).toBe(selection);
    expect(m.backend.logLocate).not.toHaveBeenCalled();
  },
);
afterEach(() => {
  wrapper?.unmount();
  disposePinia(getActivePinia()!);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("defaults to collapsed edges and navigates both ways through the real virtual list", async () => {
  await create();
  expect(log().showLongEdges).toBe(false);
  await row("a0").get('[data-graph-jump="down"]').trigger("click");
  await render();
  expect(log().selectedSha).toBe("side");
  expect(document.activeElement).toBe(row("side").element);
  expect(port.scrollTop).toBeGreaterThan(0);
  await row("a79").get('[data-graph-jump="up"]').trigger("click");
  await render();
  expect(log().selectedSha).toBe("merge");
  expect(document.activeElement).toBe(row("merge").element);
  expect(m.backend.logLocate).not.toHaveBeenCalled();
  expect(m.backend.logQuery).not.toHaveBeenCalled();
});

it.each(["Merge feature into main", "  "])("offers a single keyboard jump with subject %j", async (subject) => {
  const commits = history();
  commits.find((commit) => commit.sha === "side")!.subject = subject;
  await create(commits);
  await log().select("a0");
  row("a0").element.focus();
  key(row("a0").element, "F10", { shiftKey: true });
  await render();
  const item = document.querySelectorAll<HTMLElement>('[role="menuitem"]')[1]!;
  expect(item.title).toBe(["log.graphJumpDown:side", subject.trim()].filter(Boolean).join("\n"));
  expect(item.children).toHaveLength(subject.trim() ? 2 : 1);
  key(document.activeElement!, "ArrowDown");
  key(document.activeElement!, "Enter");
  await render();
  expect(log().selectedSha).toBe("side");
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).toBe(row("side").element);
});

it("toggles full lines without reading Git or changing selection and retains the preference on remount", async () => {
  await create();
  await wrapper.get('button[title="log.viewOptions"]').trigger("click");
  await render();
  const reads = m.backend.logCommitDetails.mock.calls.length;
  const option = wrapper.findAll("label").find((l) => l.text().includes("log.showLongEdges"))!;
  await option.get("input").setValue(true);
  await render();
  expect(row("a0").find("[data-graph-jump]").exists()).toBe(false);
  expect(row("a0").find('path[d="M 27 0 L 27 22"]').exists()).toBe(true);
  expect(log().selectedSha).toBe("merge");
  expect(m.backend.logCommitDetails).toHaveBeenCalledTimes(reads);
  expect(m.backend.logQuery).not.toHaveBeenCalled();
  wrapper.unmount();
  await create();
  expect(row("a0").find("[data-graph-jump]").exists()).toBe(false);
  log().showLongEdges = false;
  await render();
  expect(row("a0").find("[data-graph-jump]").exists()).toBe(true);
});

it.each([
  "replace",
  "filter",
  "first-parent",
  "full-lines",
  "tree",
  "navigation",
  "repo",
  "unmount",
])("ignores a captured old arrow after %s", async (change) => {
  await create();
  const click = capturedArrow();
  m.backend.logCommitDetails.mockClear();
  if (change === "replace") log().commits = [...log().commits];
  if (change === "filter") log().filters.text = "new";
  if (change === "first-parent") log().filters.firstParent = true;
  if (change === "full-lines") log().showLongEdges = true;
  if (change === "tree") m.settings.settings.git.logListMode = "tree";
  if (change === "navigation") m.workspace.generation++;
  if (change === "repo") m.workspace.repoPath = "B";
  if (change === "unmount") wrapper.unmount();
  click();
  await render();
  expect(log().selectedSha).toBe(change === "repo" ? null : "merge");
  expect(m.backend.logCommitDetails).not.toHaveBeenCalled();
});

it("does not steal focus when input focus changes before the jump scroll finishes", async () => {
  await create();
  capturedArrow()();
  const input = wrapper.get<HTMLInputElement>('input[placeholder="log.searchPlaceholder"]');
  input.element.focus();
  await render();
  expect(document.activeElement).toBe(input.element);
  expect(log().selectedSha).toBe("side");
});

it("keeps a newly focused commit visible when a previous arrow jump finishes", async () => {
  await create();
  const other = row("a1").element;
  capturedArrow()();
  other.focus();
  await render();
  expect(log().selectedSha).toBe("side");
  expect(port.scrollTop).toBe(0);
  expect(document.activeElement).toBe(other);
});

it("does not wait for details before showing the target and preserves a newer selection", async () => {
  await create();
  let resolve!: (v: any) => void;
  m.backend.logCommitDetails.mockReturnValueOnce(new Promise((r) => (resolve = r)));
  capturedArrow()();
  await render();
  expect(log().selectedSha).toBe("side");
  expect(log().detailsLoading).toBe(true);
  expect(document.activeElement).toBe(row("side").element);
  await log().select("root");
  resolve({ ...c("side"), body: "old" });
  await render();
  expect(log().selectedSha).toBe("root");
  expect(log().details?.sha).toBe("root");
});

it("rebuilds arrow endpoints when another page closes the span", async () => {
  await create();
  const all = log().commits;
  log().commits = all.slice(0, 50);
  await render();
  expect(row("a0").find("[data-graph-jump]").exists()).toBe(false);
  log().commits = all;
  await render();
  expect(row("a0").get("[data-graph-target]").attributes("data-graph-target")).toBe("side");
});

it("rejects an old published callback after a replacement has finished rendering", async () => {
  await create();
  const stale = capturedArrow();
  log().commits = [...log().commits];
  await render();
  stale();
  await render();
  expect(log().selectedSha).toBe("merge");
  capturedArrow()();
  await render();
  expect(log().selectedSha).toBe("side");
});

it("rejects an arrow when nonempty filters change without changing their graph options", async () => {
  await create();
  log().filters.text = "first query";
  await render();
  const stale = capturedArrow();
  log().filters.text = "second query";
  stale();
  await render();
  expect(log().selectedSha).toBe("merge");
});

it("shows a readable detail failure after the arrow has reached its target and allows retry", async () => {
  await create();
  m.backend.logCommitDetails.mockRejectedValueOnce(new Error("graph target details unavailable"));
  capturedArrow()();
  await render();
  expect(log().selectedSha).toBe("side");
  expect(document.activeElement).toBe(row("side").element);
  expect(wrapper.text()).toContain("graph target details unavailable");
  await log().retryDetails();
  await render();
  expect(log().details?.sha).toBe("side");
  expect(log().detailsError).toBeNull();
});

it("binds jump handlers only to arrow rows and reuses them across selection changes", async () => {
  await create();
  const listener = (sha: string) => row(sha).findComponent(CommitGraphCell).vm.$.vnode.props!.onJump;
  expect(listener("a1")).toBeUndefined();
  const arrow = listener("a0");
  expect(typeof arrow).toBe("function");
  await row("a1").trigger("contextmenu");
  await render();
  expect(log().selectedSha).toBe("a1");
  expect(listener("a0")).toBe(arrow);
  expect(listener("a1")).toBeUndefined();
});
