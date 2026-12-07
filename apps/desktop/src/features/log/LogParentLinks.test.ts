import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, shallowMount, type VueWrapper } from "@vue/test-utils";
import { createPinia, disposePinia, getActivePinia, setActivePinia } from "pinia";
import { nextTick, reactive, ref } from "vue";
import { useLogStore } from "@/stores/logStore";
import VirtualList from "@/components/common/VirtualList.vue";
import LogView from "./LogView.vue";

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
async function create(commits = history(), mode: "flat" | "tree" = "flat") {
  m.settings.settings.git.logListMode = mode;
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
        Teleport: false,
      },
    },
  });
  await render();
  port = (wrapper.findComponent(VirtualList).vm as unknown as { el: HTMLElement }).el;
  Object.defineProperty(port, "clientHeight", { configurable: true, value: 220 });
  row("merge").element.focus();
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

afterEach(() => {
  wrapper?.unmount();
  disposePinia(getActivePinia()!);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const parent = (sha: string) => wrapper.get<HTMLButtonElement>(`[data-log-parent="${sha}"]`);
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function click(sha: string) {
  parent(sha).element.focus();
  return (parent(sha).element as any).__vnode.props.onClick() as Promise<void>;
}

it("exposes every merge parent as a named button and no parent for a root", async () => {
  await create();
  expect(wrapper.findAll("[data-log-parent]").map((b) => b.attributes("data-log-parent"))).toEqual([
    "a0",
    "side",
  ]);
  expect(parent("side").attributes("aria-label")).toBe("log.goToParent:side");
  expect(parent("side").attributes("title")).toBe("side");
  await log().select("root");
  await render();
  expect(wrapper.findAll("[data-log-parent]")).toHaveLength(0);
});
it("selects and reveals a loaded non-first parent without locating or waiting for details", async () => {
  await create();
  const details = deferred<any>();
  m.backend.logCommitDetails.mockReturnValueOnce(details.promise);
  const pending = click("side");
  await render();
  await pending;
  expect(log().selectedSha).toBe("side");
  expect(log().detailsLoading).toBe(true);
  expect(document.activeElement).toBe(row("side").element);
  expect(m.backend.logLocate).not.toHaveBeenCalled();
  expect(m.backend.logQuery).not.toHaveBeenCalled();
  details.resolve({ ...c("side"), body: "" });
  await render();
});
it("shows pending parent feedback and opens a bounded missing-parent window without replacing a draft", async () => {
  await create(history().filter((c) => c.sha !== "side"));
  log().goToInput = "unfinished draft";
  const location = deferred<any>();
  m.backend.logLocate.mockReturnValueOnce(location.promise);
  m.backend.logQuery.mockResolvedValue({
    commits: [c("side", ["root"]), c("root")],
    nextOffset: 201,
    truncated: false,
  });
  const pending = click("side");
  await render();
  expect(parent("side").attributes("aria-busy")).toBe("true");
  expect(log().selectedSha).toBe("merge");
  location.resolve({ sha: "side", offset: 200 });
  await render();
  await render();
  await pending;
  expect(m.backend.logQuery).toHaveBeenCalledWith(
    expect.objectContaining({ offset: 150, limit: 150 }),
  );
  expect(log().selectedSha).toBe("side");
  expect(document.activeElement).toBe(row("side").element);
  expect(log().goToInput).toBe("unfinished draft");
});
it("keeps active filters and offers the existing reveal path when a parent is excluded", async () => {
  await create(history().filter((c) => c.sha !== "side"));
  log().filters.text = "merge";
  await render();
  m.backend.logLocate.mockResolvedValue({ sha: "side", offset: null });
  await click("side");
  await render();
  expect(log().selectedSha).toBe("merge");
  expect(log().filters.text).toBe("merge");
  expect(log().navigationMiss).toBe("side");
  expect(m.backend.logQuery).not.toHaveBeenCalled();
  expect(parent("side").attributes("aria-busy")).toBe("false");
});
it("rejects an obsolete detail button before changing navigation state", async () => {
  await create();
  const old = (parent("side").element as any).__vnode.props.onClick;
  await log().select("a1");
  await render();
  m.backend.logCommitDetails.mockClear();
  await old();
  await render();
  expect(log().selectedSha).toBe("a1");
  expect(m.backend.logLocate).not.toHaveBeenCalled();
  expect(m.backend.logCommitDetails).not.toHaveBeenCalled();
});

it.each(["flat", "tree"] as const)(
  "supports Enter and Space on parent buttons in %s mode",
  async (mode) => {
    await create(history(), mode);
    for (const shortcut of ["Enter", " "]) {
      await log().select("merge");
      await render();
      parent("side").element.focus();
      key(parent("side").element, shortcut);
      await render();
      expect(log().selectedSha).toBe("side");
      expect(document.activeElement).toBe(row("side").element);
    }
    expect(m.backend.logLocate).not.toHaveBeenCalled();
  },
);

it.each(["Enter", " "])(
  "ignores modified, repeating and composing %s on a parent",
  async (shortcut) => {
    await create();
    m.backend.logCommitDetails.mockClear();
    for (const flag of ["repeat", "isComposing", "ctrlKey", "metaKey", "altKey", "shiftKey"])
      key(parent("side").element, shortcut, { [flag]: true });
    key(parent("side").element, shortcut, { keyCode: 229 });
    await render();
    expect(log().selectedSha).toBe("merge");
    expect(m.backend.logCommitDetails).not.toHaveBeenCalled();
  },
);

it("shares repeated pointer activation during both locate and window reads", async () => {
  await create(history().filter((c) => c.sha !== "side"));
  const location = deferred<any>(),
    page = deferred<any>();
  m.backend.logLocate.mockReturnValueOnce(location.promise);
  m.backend.logQuery.mockReturnValueOnce(page.promise);
  const first = click("side");
  await render();
  await click("side");
  location.resolve({ sha: "side", offset: 200 });
  await render();
  await click("side");
  expect(m.backend.logLocate).toHaveBeenCalledTimes(1);
  expect(m.backend.logQuery).toHaveBeenCalledTimes(1);
  page.resolve({ commits: [c("side")], nextOffset: 201, truncated: false });
  await render();
  await render();
  await first;
  expect(log().selectedSha).toBe("side");
  expect(document.activeElement).toBe(row("side").element);
});

it.each(["filter", "metadata", "parent", "repository", "navigation", "unmount"])(
  "rejects a captured parent after %s",
  async (change) => {
    await create();
    const old = (parent("side").element as any).__vnode.props.onClick;
    if (change === "filter") log().filters.text = "new";
    if (change === "metadata") log().details = { ...log().details!, subject: "new metadata" };
    if (change === "parent") log().details!.parents[1] = "changed-parent";
    if (change === "repository") m.workspace.repoPath = "B";
    if (change === "navigation") m.workspace.generation++;
    if (change === "unmount") wrapper.unmount();
    await render();
    const selected = log().selectedSha;
    m.backend.logCommitDetails.mockClear();
    await old();
    await render();
    expect(log().selectedSha).toBe(selected);
    expect(m.backend.logLocate).not.toHaveBeenCalled();
    expect(m.backend.logCommitDetails).not.toHaveBeenCalled();
  },
);

it.each([
  "selection",
  "filter",
  "metadata",
  "parent",
  "repository",
  "navigation",
  "unmount",
  "new-parent",
  "same-selection",
  "select-all",
  "refresh",
])("releases a pending link handler and listeners after %s", async (change) => {
  await create(history().filter((c) => c.sha !== "side"));
  const add = vi.spyOn(document, "addEventListener"),
    remove = vi.spyOn(document, "removeEventListener");
  const response = deferred<any>();
  m.backend.logLocate.mockReturnValueOnce(response.promise);
  let done = false;
  const pending = click("side").then(() => {
    done = true;
  });
  await render();
  expect(done).toBe(false);
  const focus = add.mock.calls.find(([name]) => name === "focusin")![1];
  const pointer = add.mock.calls.find(([name]) => name === "pointerdown")![1];
  if (change === "selection") await log().select("a1");
  if (change === "same-selection") await log().select("merge");
  if (change === "select-all") await log().selectAll(undefined, "merge");
  if (change === "refresh") {
    vi.mocked(log().load).mockRestore();
    m.backend.logQuery.mockResolvedValue({ commits: history(), nextOffset: 83, truncated: false });
    await log().load(true);
  }
  if (change === "filter") {
    log().filters.text = "new";
    log().filters.text = null;
  }
  if (change === "metadata") log().details = { ...log().details!, subject: "new metadata" };
  if (change === "parent") log().details!.parents[1] = "changed-parent";
  if (change === "repository") m.workspace.repoPath = "B";
  if (change === "navigation") m.workspace.generation++;
  if (change === "unmount") wrapper.unmount();
  if (change === "new-parent") {
    const replacement = click("a0");
    await render();
    await replacement;
  }
  await render();
  expect(done).toBe(true);
  await pending;
  expect(remove).toHaveBeenCalledWith("focusin", focus);
  expect(remove).toHaveBeenCalledWith("pointerdown", pointer, true);
  response.reject(new Error("late parent lookup failure"));
  await render();
  expect(m.toast).not.toHaveBeenCalled();
});

it("keeps the newer missing-parent request when the old response arrives last", async () => {
  await create(history().filter((c) => !["side", "a0"].includes(c.sha)));
  const first = deferred<any>(),
    second = deferred<any>();
  m.backend.logLocate.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  m.backend.logQuery.mockResolvedValue({ commits: [c("a0")], nextOffset: 201, truncated: false });
  const old = click("side");
  await render();
  const current = click("a0");
  await render();
  await old;
  second.resolve({ sha: "a0", offset: 200 });
  await render();
  await render();
  await current;
  first.resolve({ sha: "side", offset: 400 });
  await render();
  expect(log().selectedSha).toBe("a0");
  expect(m.backend.logQuery).toHaveBeenCalledTimes(1);
  expect(m.toast).not.toHaveBeenCalled();
});

it.each(["input", "outside-pointer"])(
  "does not steal focus after %s while locating",
  async (change) => {
    await create(history().filter((c) => c.sha !== "side"));
    const response = deferred<any>();
    m.backend.logLocate.mockReturnValueOnce(response.promise);
    m.backend.logQuery.mockResolvedValue({
      commits: [c("side")],
      nextOffset: 201,
      truncated: false,
    });
    const pending = click("side");
    await render();
    const input = wrapper.get<HTMLInputElement>(
      'input[placeholder="log.searchPlaceholder"]',
    ).element;
    if (change === "input") input.focus();
    else document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    response.resolve({ sha: "side", offset: 200 });
    await render();
    await render();
    await pending;
    expect(log().selectedSha).toBe("side");
    expect(document.activeElement).not.toBe(row("side").element);
    if (change === "input") expect(document.activeElement).toBe(input);
  },
);

it("clears failed lookup feedback and permits an explicit retry", async () => {
  await create(history().filter((c) => c.sha !== "side"));
  m.backend.logLocate.mockRejectedValueOnce(new Error("parent unavailable"));
  await click("side");
  await render();
  expect(m.toast).toHaveBeenCalledExactlyOnceWith({
    title: "log.failed",
    description: "parent unavailable",
  });
  expect(parent("side").attributes("aria-busy")).toBe("false");
  m.backend.logLocate.mockResolvedValue({ sha: "side", offset: 200 });
  m.backend.logQuery.mockResolvedValue({ commits: [c("side")], nextOffset: 201, truncated: false });
  const pending = click("side");
  await render();
  await render();
  await pending;
  expect(log().selectedSha).toBe("side");
  expect(m.toast).toHaveBeenCalledTimes(1);
});

it("keeps a parent lookup when a background refresh is skipped by the store", async () => {
  await create(history().filter((c) => c.sha !== "side"));
  const response = deferred<any>();
  m.backend.logLocate.mockReturnValueOnce(response.promise);
  m.backend.logQuery.mockResolvedValue({ commits: [c("side")], nextOffset: 201, truncated: false });
  const pending = click("side");
  await render();
  vi.mocked(log().load).mockRestore();
  await log().load(true, true);
  expect(parent("side").attributes("aria-busy")).toBe("true");
  expect(m.backend.logQuery).not.toHaveBeenCalled();
  response.resolve({ sha: "side", offset: 200 });
  await render();
  await render();
  await pending;
  expect(log().selectedSha).toBe("side");
  expect(document.activeElement).toBe(row("side").element);
});
