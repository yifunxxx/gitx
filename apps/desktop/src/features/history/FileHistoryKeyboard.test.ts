import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { nextTick, reactive } from "vue";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { useHistoryStore } from "@/stores/historyStore";
import FileHistoryView from "./FileHistoryView.vue";
import VirtualList from "@/components/common/VirtualList.vue";

const m = vi.hoisted(() => ({ ws: {} as any, fileHistory: vi.fn(), diffFileAt: vi.fn() }));
vi.mock("@/lib/backend", () => ({ getBackend: () => m }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => ({}) }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({}) }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock("vue-i18n", () => ({
  useI18n: () => ({
    t: (key: string, args?: { file: string }) => (args ? `${key}: ${args.file}` : key),
  }),
}));

enableAutoUnmount(afterEach);
let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  pinia = createPinia();
  setActivePinia(pinia);
  m.ws = reactive({ repoPath: "A", repoId: "A", isRepo: true, navigationToken: () => 1 });
  m.diffFileAt.mockImplementation(async ({ rightRev }) => diff(rightRev));
});
afterEach(() => {
  disposePinia(pinia);
  vi.unstubAllGlobals();
});
const commit = (i: number) => ({
  sha: `sha-${i}`,
  shortSha: String(i),
  subject: `Revision ${i}`,
  parents: ["parent"],
  author: "QA",
  authorEmail: "qa@example.test",
  authorTime: 0,
  pathAtCommit: "旧路径.txt",
  origPath: "更旧.txt",
  status: "R",
});
const diff = (rev: string) => ({ path: rev, hunks: [], binary: false, tooLarge: false });
function deferred() {
  let resolve!: (value: any) => void, reject!: (error: Error) => void;
  const promise = new Promise<any>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function setup(count = 100, truncated = true) {
  m.fileHistory.mockResolvedValueOnce({
    commits: Array.from({ length: count }, (_, i) => commit(i)),
    truncated,
    nextOffset: count,
  });
  const store = useHistoryStore();
  await store.openFileHistory("新路径.txt");
  const tab = store.tabs[0]!;
  const view = mount(FileHistoryView, {
    attachTo: document.body,
    props: { tabId: tab.id },
    global: {
      stubs: {
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        CodeMirrorDiff: { template: '<div contenteditable="true" />' },
      },
    },
  });
  await flushPromises();
  const list = view.getComponent(VirtualList);
  const port = list.get<HTMLElement>(".overflow-auto");
  Object.defineProperty(port.element, "clientHeight", { configurable: true, value: 260 });
  const key = async (key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    port.element.dispatchEvent(event);
    await nextTick();
    return event;
  };
  return { view, list, port, store, tab, key };
}

it("provides one named listbox entry with selected revision semantics and a separate footer", async () => {
  const { list, port, tab } = await setup();
  expect(port.attributes("role")).toBe("listbox");
  expect(port.attributes("aria-label")).toContain(tab.filePath);
  expect(port.attributes("tabindex")).toBe("0");
  const options = list.findAll('[role="option"]');
  expect(options.length).toBeGreaterThan(1);
  expect(options.every((row) => row.attributes("tabindex") === "-1")).toBe(true);
  expect(options[0]!.attributes("aria-selected")).toBe("true");
  expect(options[0]!.attributes("aria-posinset")).toBe("1");
  expect(options[0]!.attributes("aria-setsize")).toBe("100");
  expect(port.attributes("aria-activedescendant")).toBe(options[0]!.attributes("id"));
  expect(port.text()).not.toContain("log.loadMore");
});

it("navigates and clamps 10000 revisions while keeping virtual DOM and focus bounded", async () => {
  const { list, port, tab, key } = await setup(10000);
  port.element.focus();
  for (const [input, expected] of [
    ["ArrowDown", 1],
    ["PageDown", 6],
    ["PageUp", 1],
    ["ArrowUp", 0],
    ["End", 9999],
    ["ArrowDown", 9999],
    ["Home", 0],
    ["ArrowUp", 0],
  ] as const) {
    expect((await key(input)).defaultPrevented).toBe(true);
    expect(tab.selectedSha).toBe(`sha-${expected}`);
    expect(document.activeElement).toBe(port.element);
    expect(list.findAll('[role="option"]').length).toBeLessThan(40);
    const active = document.getElementById(port.attributes("aria-activedescendant")!);
    expect(active?.getAttribute("aria-selected")).toBe("true");
    expect(active?.textContent).toContain(`Revision ${expected}`);
  }
  expect(m.fileHistory).toHaveBeenCalledTimes(1);
  await flushPromises();
  expect(tab.diff?.path).toBe("sha-0");
});

it("selects nearby revisions at the end without scanning earlier commits", async () => {
  const { tab, list, key } = await setup(10000, false);
  await key("End");
  await flushPromises();
  const middle = tab.commits[5000]!;
  const sha = middle.sha;
  const read = vi.fn(() => sha);
  Object.defineProperty(middle, "sha", { configurable: true, get: read });
  await key("ArrowUp");
  await flushPromises();
  expect(tab.selectedSha).toBe("sha-9998");
  const row = list.get('[role="option"][aria-posinset="9998"]');
  await row.trigger("click");
  await flushPromises();
  expect(tab.diff?.path).toBe("sha-9997");
  expect(read).not.toHaveBeenCalled();
});

it("uses the requested revision when its previous row position is stale", async () => {
  const { store, tab, key } = await setup();
  await store.select(tab, "sha-50", 3);
  expect(tab.diff?.path).toBe("sha-50");
  await key("ArrowDown");
  expect(tab.selectedSha).toBe("sha-51");
  await store.select(tab, "missing", 51);
  expect(tab.selectedSha).toBe("sha-51");
});

it("moves selection immediately while diff requests finish out of order without stealing focus", async () => {
  const { view, port, tab, key } = await setup();
  const older = deferred(),
    newer = deferred();
  m.diffFileAt.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
  port.element.focus();
  await key("ArrowDown");
  expect(tab.diffLoading).toBe(true);
  expect(view.text()).toContain("common.loading");
  await key("ArrowDown", { repeat: true });
  expect(tab.selectedSha).toBe("sha-2");
  const external = view.get<HTMLInputElement>('input[type="checkbox"]');
  external.element.focus();
  newer.resolve(diff("newer"));
  older.resolve(diff("older"));
  await flushPromises();
  expect(tab.diff?.path).toBe("newer");
  expect(document.activeElement).toBe(external.element);
  expect(m.diffFileAt).toHaveBeenLastCalledWith(
    expect.objectContaining({ filePath: "旧路径.txt", leftPath: "更旧.txt", rightRev: "sha-2" }),
  );
});

it.each(["retry", "refresh"])("keeps the list reload accessible after %s", async (action) => {
  const { store, tab, view } = await setup();
  if (action === "retry") {
    m.fileHistory.mockRejectedValueOnce(new Error("history unavailable"));
    await store.load(tab, true);
    await flushPromises();
  }
  const button = view.findAll("button").find((b) => b.text() === "history." + action)!;
  button.element.focus();
  const pending = deferred();
  m.fileHistory.mockReturnValueOnce(pending.promise);
  await button.trigger("click");
  const region = view.get('[role="region"][aria-busy="true"]');
  expect(region.attributes("aria-label")).toContain(tab.filePath);
  expect(document.activeElement).toBe(region.element);
  const checkbox = view.get<HTMLInputElement>('input[type="checkbox"]').element;
  if (action === "refresh") checkbox.focus();
  pending.resolve({ commits: [commit(700)], truncated: false, nextOffset: 1 });
  await flushPromises();
  expect(region.attributes("aria-busy")).toBe("false");
  expect(region.get('[role="listbox"]').attributes("tabindex")).toBe("0");
  expect(document.activeElement).toBe(action === "refresh" ? checkbox : region.element);
  expect(tab.selectedSha).toBe("sha-700");
});

it("keeps diff retry focus in the preview and respects subsequent focus changes", async () => {
  const { view, tab, key } = await setup();
  m.diffFileAt.mockRejectedValueOnce(new Error("diff denied"));
  await key("ArrowDown");
  await flushPromises();
  const retry = view.findAll("button").find((button) => button.text() === "history.retry")!;
  retry.element.focus();
  const pending = deferred();
  m.diffFileAt.mockReturnValueOnce(pending.promise);
  await retry.trigger("click");
  expect(document.activeElement).not.toBe(document.body);
  const preview = view.get('[role="region"][aria-busy="true"]');
  expect(preview.attributes("aria-label")).toContain(tab.filePath);
  expect(document.activeElement).toBe(preview.element);
  const external = view.get<HTMLInputElement>('input[type="checkbox"]');
  external.element.focus();
  pending.resolve(diff("retried"));
  await flushPromises();
  expect(tab.diff?.path).toBe("retried");
  expect(preview.attributes("aria-busy")).toBe("false");
  expect(document.activeElement).toBe(external.element);
});

it("mouse selection shares stable focus, deduplicates double-click and supports keyboard retry", async () => {
  const { list, port, tab, key } = await setup();
  const pending = deferred();
  m.diffFileAt.mockReturnValueOnce(pending.promise);
  const row = list.findAll("button")[2]!;
  await row.trigger("click");
  expect(document.activeElement).toBe(port.element);
  await row.trigger("click");
  await row.trigger("dblclick");
  await key("Enter");
  expect(m.diffFileAt).toHaveBeenCalledTimes(2);
  pending.reject(new Error("diff denied"));
  await flushPromises();
  expect(tab.diffError).toBe("diff denied");
  await key("Enter", { repeat: true });
  expect(m.diffFileAt).toHaveBeenCalledTimes(2);
  await key(" ");
  await flushPromises();
  expect(tab.diffError).toBeNull();
  expect(tab.diff?.path).toBe("sha-2");
});

it.each([
  { ctrlKey: true },
  { metaKey: true },
  { altKey: true },
  { shiftKey: true },
  { isComposing: true },
  { keyCode: 229 },
])("ignores modified/composing navigation %j", async (init) => {
  const { tab, key } = await setup();
  const event = await key("ArrowDown", init);
  expect(event.defaultPrevented).toBe(false);
  expect(tab.selectedSha).toBe("sha-0");
  expect(m.diffFileAt).toHaveBeenCalledTimes(1);
});

it("ignores handled keys and unrelated controls", async () => {
  const { view, port, tab, key } = await setup();
  const handled = new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true });
  handled.preventDefault();
  port.element.dispatchEvent(handled);
  for (const control of view
    .findAll("button, input")
    .filter((el) => !port.element.contains(el.element))) {
    await control.trigger("keydown", { key: "End" });
  }
  expect((await key("ArrowRight")).defaultPrevented).toBe(false);
  expect(tab.selectedSha).toBe("sha-0");
  expect(m.fileHistory).toHaveBeenCalledTimes(1);
  expect(m.diffFileAt).toHaveBeenCalledTimes(1);
});

it("preserves list focus and valid descendant references when wheel scrolling unmounts the selection", async () => {
  const { list, port, tab, key } = await setup(10000);
  port.element.focus();
  (list.vm as unknown as { scrollToIndex(index: number): void }).scrollToIndex(9000);
  await nextTick();
  expect(tab.selectedSha).toBe("sha-0");
  expect(document.activeElement).toBe(port.element);
  expect(port.attributes("aria-activedescendant")).toBeUndefined();
  await key("ArrowDown");
  expect(tab.selectedSha).toBe("sha-1");
  expect(port.element.scrollTop).toBe(52);
  expect(document.getElementById(port.attributes("aria-activedescendant")!)?.textContent).toContain(
    "Revision 1",
  );
});

it("does not paginate on End and keeps navigation available during failed page reads and retry", async () => {
  const { view, port, store, tab, key } = await setup(20);
  await key("End");
  expect(tab.selectedSha).toBe("sha-19");
  expect(m.fileHistory).toHaveBeenCalledTimes(1);
  const pending = deferred();
  m.fileHistory.mockReturnValueOnce(pending.promise);
  const loading = store.load(tab, false);
  await key("ArrowUp");
  expect(tab.selectedSha).toBe("sha-18");
  pending.reject(new Error("page denied"));
  await loading;
  await flushPromises();
  expect(view.text()).toContain("page denied");
  expect(port.text()).not.toContain("page denied");
  m.fileHistory.mockResolvedValueOnce({
    commits: [commit(19), commit(20)],
    truncated: false,
    nextOffset: 21,
  });
  await view
    .findAll("button")
    .find((button) => button.text() === "history.retry")!
    .trigger("click");
  await flushPromises();
  expect(tab.selectedSha).toBe("sha-18");
  await key("End");
  expect(tab.selectedSha).toBe("sha-20");
});

it.each([false, true])(
  "returns page activation to the list without reclaiming focus after completion (leave=%s)",
  async (leave) => {
    const { view, port, tab, key } = await setup(20);
    port.element.focus();
    await key("End");
    const pending = deferred();
    m.fileHistory.mockReturnValueOnce(pending.promise);
    const more = view
      .findAll<HTMLButtonElement>("button")
      .find((button) => button.text() === "log.loadMore")!;
    more.element.focus();
    await more.trigger("click");
    expect(tab.loading).toBe(true);
    expect(document.activeElement).toBe(port.element);
    expect(tab.selectedSha).toBe("sha-19");
    const checkbox = view.get<HTMLInputElement>('input[type="checkbox"]');
    if (leave) checkbox.element.focus();
    pending.resolve({ commits: [commit(19), commit(20)], truncated: false, nextOffset: 21 });
    await flushPromises();
    expect(view.findAll("button").some((button) => button.text() === "log.loadMore")).toBe(false);
    expect(document.activeElement).toBe(leave ? checkbox.element : port.element);
    if (!leave) {
      await key("End");
      expect(tab.selectedSha).toBe("sha-20");
    }
  },
);

it("reveals selection on reentry without rereading or moving focus on background updates", async () => {
  const { view, list, port, tab, key } = await setup(1000);
  port.element.focus();
  await key("End");
  await flushPromises();
  const checkbox = view.get<HTMLInputElement>('input[type="checkbox"]');
  checkbox.element.focus();
  (list.vm as unknown as { scrollToIndex(index: number): void }).scrollToIndex(0);
  await nextTick();
  const calls = m.diffFileAt.mock.calls.length;
  port.element.focus();
  await nextTick();
  expect(port.element.scrollTop).toBe(1000 * 52 - 260);
  expect(tab.selectedSha).toBe("sha-999");
  expect(m.diffFileAt).toHaveBeenCalledTimes(calls);
});

it("keeps the reading position when loading more with the selected revision scrolled away", async () => {
  const { view, list, port, tab } = await setup(100);
  // Stay clear of EOF clamping: happy-dom has no real ResizeObserver layout.
  (list.vm as unknown as { scrollToIndex(index: number): void }).scrollToIndex(70);
  await nextTick();
  const top = port.element.scrollTop;
  const more = view
    .findAll<HTMLButtonElement>("button")
    .find((button) => button.text() === "log.loadMore")!;
  more.element.focus();
  const pending = deferred();
  m.fileHistory.mockReturnValueOnce(pending.promise);
  await more.trigger("click");
  expect(document.activeElement).toBe(port.element);
  expect(port.element.scrollTop).toBe(top);
  expect(tab.selectedSha).toBe("sha-0");
  pending.resolve({ commits: [commit(99), commit(100)], truncated: false, nextOffset: 101 });
  await flushPromises();
  expect(port.element.scrollTop).toBe(top);
});

it.each(["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Enter", " "])(
  "recovers missing selection with %s even in a tiny viewport",
  async (input) => {
    const { port, tab, key } = await setup(3, false);
    tab.selectedSha = null;
    Object.defineProperty(port.element, "clientHeight", { configurable: true, value: 20 });
    await key(input);
    expect(tab.selectedSha).toBe("sha-0");
    await key("PageDown");
    expect(tab.selectedSha).toBe("sha-1");
    await key("PageDown");
    await key("PageDown");
    expect(tab.selectedSha).toBe("sha-2");
  },
);

it("leaves diff editor keys alone and gives separate mounted history lists unique IDs", async () => {
  const first = await setup();
  first.tab.diff = { ...diff("one"), hunks: [{}] } as any;
  await nextTick();
  const editor = first.view.get('[contenteditable="true"]');
  await editor.trigger("keydown", { key: "End" });
  await editor.trigger("keydown", { key: "ArrowDown" });
  expect(first.tab.selectedSha).toBe("sha-0");
  first.tab.diff = null;
  const pair = mount(
    {
      components: { FileHistoryView },
      setup: () => ({ id: first.tab.id }),
      template: '<FileHistoryView :tab-id="id" /><FileHistoryView :tab-id="id" />',
    },
    {
      global: {
        stubs: {
          Splitpanes: { template: "<div><slot /></div>" },
          Pane: { template: "<div><slot /></div>" },
        },
      },
    },
  );
  await nextTick();
  const lists = pair.findAll('[role="listbox"]');
  expect(lists).toHaveLength(2);
  expect(lists[0]!.attributes("aria-activedescendant")).not.toBe(
    lists[1]!.attributes("aria-activedescendant"),
  );
});

it.each([
  ["Home", "ctrlKey", 0],
  ["End", "ctrlKey", 9999],
  ["Home", "metaKey", 0],
  ["End", "metaKey", 9999],
] as const)(
  "owns %s with %s and keeps its loaded boundary visible",
  async (input, modifier, index) => {
    const { list, port, tab, key } = await setup(10000);
    port.element.focus();
    await key("PageDown");
    const event = await key(input, { [modifier]: true });
    expect(event.defaultPrevented).toBe(true);
    expect(tab.selectedSha).toBe(`sha-${index}`);
    expect(document.activeElement).toBe(port.element);
    const active = document.getElementById(port.attributes("aria-activedescendant")!);
    expect(active?.getAttribute("aria-selected")).toBe("true");
    expect(active?.textContent).toContain(`Revision ${index}`);
    expect(list.findAll('[role="option"]').length).toBeLessThan(40);
    expect(port.element.scrollTop).toBe(index === 0 ? 0 : 10000 * 52 - 260);
    await flushPromises();
    const reads = m.diffFileAt.mock.calls.length;
    await key(input, { [modifier]: true, repeat: true });
    expect(m.diffFileAt).toHaveBeenCalledTimes(reads);
    expect(m.fileHistory).toHaveBeenCalledTimes(1);
  },
);

it.each(["ctrlKey", "metaKey"] as const)(
  "continues from %s boundaries while previous diffs are pending",
  async (modifier) => {
    const { port, tab, key } = await setup();
    port.element.focus();
    const pending = deferred();
    m.diffFileAt.mockReturnValueOnce(pending.promise);
    await key("End", { [modifier]: true });
    expect(tab.selectedSha).toBe("sha-99");
    expect(tab.diffLoading).toBe(true);
    await key("ArrowUp");
    expect(tab.selectedSha).toBe("sha-98");
    await key("Home", { [modifier]: true });
    await key("ArrowDown");
    expect(tab.selectedSha).toBe("sha-1");
    pending.resolve(diff("old-end"));
    await flushPromises();
    expect(tab.diff?.path).toBe("sha-1");
    expect(document.activeElement).toBe(port.element);
    expect(m.fileHistory).toHaveBeenCalledTimes(1);
  },
);

it.each([{ altKey: true }, { shiftKey: true }, { isComposing: true }, { keyCode: 229 }])(
  "leaves modified boundary shortcuts alone during %j",
  async (extra) => {
    const { tab, key } = await setup();
    for (const modifier of ["ctrlKey", "metaKey"]) {
      for (const input of ["Home", "End"]) {
        expect((await key(input, { [modifier]: true, ...extra })).defaultPrevented).toBe(false);
      }
    }
    expect(tab.selectedSha).toBe("sha-0");
    expect(m.diffFileAt).toHaveBeenCalledTimes(1);
  },
);

it("does not capture boundary shortcuts from toolbar, editor, or handled events", async () => {
  const { view, port, tab } = await setup();
  tab.diff = { ...diff("one"), hunks: [{}] } as any;
  await nextTick();
  const controls = [view.get('input[type="checkbox"]'), view.get('[contenteditable="true"]')];
  for (const modifier of ["ctrlKey", "metaKey"]) {
    for (const control of controls) {
      const event = new KeyboardEvent("keydown", {
        key: "End",
        [modifier]: true,
        bubbles: true,
        cancelable: true,
      });
      control.element.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    const handled = new KeyboardEvent("keydown", {
      key: "End",
      [modifier]: true,
      bubbles: true,
      cancelable: true,
    });
    handled.preventDefault();
    port.element.dispatchEvent(handled);
  }
  await nextTick();
  expect(tab.selectedSha).toBe("sha-0");
  expect(m.diffFileAt).toHaveBeenCalledTimes(1);
});

it.each(["refresh", "close", "source", "branches"])(
  "rejects detached row events and late diff focus on %s",
  async (change) => {
    const { view, list, store, tab } = await setup();
    const pending = deferred();
    m.diffFileAt.mockReturnValueOnce(pending.promise);
    void store.select(tab, "sha-1");
    await nextTick();
    const stale = list.findAll("button")[3]!;
    m.fileHistory.mockResolvedValueOnce({
      commits: [commit(800)],
      truncated: false,
      nextOffset: 1,
    });
    if (change === "refresh") await store.load(tab, true);
    else if (change === "close") store.closeTab(tab.id);
    else if (change === "source") m.ws.repoId = "B";
    else {
      await store.toggleAllBranches(tab.id);
      await view.setProps({ tabId: store.activeId! });
    }
    await flushPromises();
    const calls = m.diffFileAt.mock.calls.length;
    await stale.trigger("click");
    await stale.trigger("keydown", { key: "End" });
    pending.resolve(diff("stale"));
    await flushPromises();
    expect(m.diffFileAt).toHaveBeenCalledTimes(calls);
    expect(tab.diff?.path).not.toBe("stale");
    expect(tab.selectedSha).not.toBe("sha-3");
  },
);
