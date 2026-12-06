import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { nextTick, reactive } from "vue";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import CompareView from "./CompareView.vue";
import PathTreeList from "@/components/files/PathTreeList.vue";
import { useCompareStore } from "@/stores/compareStore";

const m = vi.hoisted(() => ({
  ws: {} as any,
  layout: {} as any,
  diffRefs: vi.fn(),
  diffCombined: vi.fn(),
  logQuery: vi.fn(),
  openRevDiff: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => m.layout }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({ openRevDiff: m.openRevDiff }) }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));

enableAutoUnmount(afterEach);
let pinia: ReturnType<typeof createPinia>;
const forward = { path: "new.txt", origPath: "old.txt", status: "R100" };
const reverse = { path: "old.txt", origPath: "new.txt", status: "R100" };
const modified = { path: "same.txt", origPath: null, status: "M" };
const result = (left: string, right: string, files = [forward, modified]) => ({
  left,
  right,
  files,
});
function deferred() {
  let resolve!: (value: any) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<any>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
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
  m.layout = reactive({ activeEditorKind: "compare" });
  m.diffRefs.mockImplementation(async ({ left, right }) => result(left, right));
  m.openRevDiff.mockImplementation(async () => {
    m.layout.activeEditorKind = "diff";
  });
});
afterEach(() => {
  disposePinia(pinia);
  vi.unstubAllGlobals();
});

async function setup() {
  const store = useCompareStore();
  const tab = (await store.compareVersions("left", "right"))!;
  const view = mount(CompareView, {
    attachTo: document.body,
    props: { tabId: tab.id },
    global: {
      stubs: {
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        ViewportDiff: true,
      },
    },
  });
  await flushPromises();
  const row = (name = "new.txt") =>
    view
      .getComponent(PathTreeList)
      .findAll<HTMLElement>('[role="treeitem"]')
      .find((el) => el.text().includes(name))!;
  return { store, tab, view, row };
}
function input(row: HTMLElement, kind: string) {
  const event =
    kind === "Enter" || kind === " "
      ? new KeyboardEvent("keydown", { key: kind, bubbles: true, cancelable: true })
      : new MouseEvent(kind, { bubbles: true, cancelable: true });
  row.dispatchEvent(event);
}

it.each(["click", "dblclick", "Enter", " "])(
  "opens the current copied rename entry on %s",
  async (kind) => {
    const { row } = await setup();
    input(row().element, kind);
    await flushPromises();
    expect(m.openRevDiff).toHaveBeenCalledExactlyOnceWith("new.txt", "left", "right", "old.txt");
  },
);

it.each(
  ["swap", "reload"].flatMap((operation) =>
    ["click", "dblclick", "Enter", " "].map((kind) => ({ operation, kind })),
  ),
)(
  "rejects a still-mounted $kind before $operation publishes its loading view",
  async ({ operation, kind }) => {
    const { store, tab, row } = await setup();
    const old = row().element,
      response = deferred();
    m.diffRefs.mockReturnValueOnce(response.promise);
    const pending = operation === "swap" ? store.swap(tab.id) : store.reload(tab);
    expect(old.isConnected).toBe(true);
    input(old, kind);
    expect(m.openRevDiff).not.toHaveBeenCalled();
    expect(m.layout.activeEditorKind).toBe("compare");
    response.resolve(result(tab.left, tab.right, [reverse, modified]));
    await pending;
  },
);

it.each(["click", "dblclick", "Enter", " "])(
  "rejects a detached same-path %s after swapping and accepts the new row",
  async (kind) => {
    const { store, tab, row } = await setup();
    const old = row("same.txt").element;
    m.diffRefs.mockResolvedValueOnce(result("right", "left", [reverse, modified]));
    await store.swap(tab.id);
    await flushPromises();
    expect(old.isConnected).toBe(false);
    input(old, kind);
    expect(m.openRevDiff).not.toHaveBeenCalled();
    input(row("same.txt").element, kind);
    await flushPromises();
    expect(m.openRevDiff).toHaveBeenCalledExactlyOnceWith("same.txt", "right", "left", undefined);
  },
);

it("does not retarget a removed row to the replacement tab with the same ID", async () => {
  const { store, tab, row } = await setup();
  const old = row().element;
  store.closeTab(tab.id);
  await store.compareVersions("left", "right");
  await flushPromises();
  input(old, "dblclick");
  expect(m.openRevDiff).not.toHaveBeenCalled();
});

it("does not retarget an old file event after the view changes tabs", async () => {
  const { store, view, row } = await setup();
  const old = row().element;
  const other = (await store.compareVersions("another", "target"))!;
  await view.setProps({ tabId: other.id });
  await nextTick();
  input(old, "click");
  expect(m.openRevDiff).not.toHaveBeenCalled();
});

it("does not open a file from stale results after a failed reload", async () => {
  const { store, tab, row } = await setup();
  const old = row().element;
  m.diffRefs.mockRejectedValueOnce(new Error("unavailable"));
  await store.reload(tab);
  await flushPromises();
  input(old, "Enter");
  expect(m.openRevDiff).not.toHaveBeenCalled();
});

it("rejects direct file commands while the comparison is loading", async () => {
  const { store, tab } = await setup();
  const response = deferred();
  m.diffRefs.mockReturnValueOnce(response.promise);
  const pending = store.swap(tab.id);
  await store.openFile(tab, forward.path, forward.origPath);
  expect(m.openRevDiff).not.toHaveBeenCalled();
  response.resolve(result("right", "left", [reverse]));
  await pending;
});

it.each(["path", "rename", "status"])(
  "rejects an event with obsolete %s metadata",
  async (change) => {
    const { view, tab } = await setup();
    const tree = view.getComponent(PathTreeList);
    const stale = { ...tab.files[0]! };
    if (change === "path") stale.path = "missing.txt";
    else if (change === "rename") stale.origPath = "another.txt";
    else stale.status = "D";
    tree.vm.$emit("open", stale);
    await flushPromises();
    expect(m.openRevDiff).not.toHaveBeenCalled();
    tree.vm.$emit("open", { ...tab.files[0]!, directoryLeaf: false });
    expect(m.openRevDiff).toHaveBeenCalledExactlyOnceWith("new.txt", "left", "right", "old.txt");
  },
);

it.each(["reload", "swap"])(
  "invalidates a captured tree listener through a full %s cycle",
  async (operation) => {
    const { view, store, tab } = await setup();
    const listener = view.getComponent(PathTreeList).vm.$.vnode.props!.onOpen as (
      file: any,
    ) => void;
    // Even reusing the same array cannot revive a prior result after a read.
    m.diffRefs.mockResolvedValueOnce(result(tab.left, tab.right, tab.files));
    await (operation === "reload" ? store.reload(tab) : store.swap(tab.id));
    await flushPromises();
    listener({ ...forward });
    expect(m.openRevDiff).not.toHaveBeenCalled();
  },
);

it("does not invalidate a second opening while the same current file diff is pending", async () => {
  const { row } = await setup();
  const pending = deferred();
  m.openRevDiff.mockReturnValue(pending.promise);
  input(row().element, "click");
  input(row().element, "dblclick");
  expect(m.openRevDiff).toHaveBeenCalledTimes(2);
  expect(
    m.openRevDiff.mock.calls.every((args) => args[0] === "new.txt" && args[3] === "old.txt"),
  ).toBe(true);
  pending.resolve(undefined);
  await flushPromises();
});

it("blocks stale file commands during combined loading and after failure, then recovers", async () => {
  const { store, tab, row } = await setup();
  const old = row().element,
    pending = deferred();
  m.diffCombined.mockReturnValueOnce(pending.promise);
  const loading = store.showCombined(tab);
  input(old, "click");
  await store.openFile(tab, forward.path, forward.origPath);
  expect(m.openRevDiff).not.toHaveBeenCalled();
  pending.reject(new Error("combined failed"));
  await loading;
  await store.openFile(tab, forward.path, forward.origPath);
  expect(m.openRevDiff).not.toHaveBeenCalled();
  m.diffCombined.mockResolvedValueOnce({ files: [] });
  await store.showCombined(tab);
  await flushPromises();
  input(row().element, "Enter");
  expect(m.openRevDiff).toHaveBeenCalledExactlyOnceWith("new.txt", "left", "right", "old.txt");
});

it.each(["missing", "renamed"])(
  "rejects direct %s file targets outside the current result",
  async (target) => {
    const { store, tab } = await setup();
    await store.openFile(tab, target === "missing" ? "missing.txt" : forward.path, "wrong-old.txt");
    expect(m.openRevDiff).not.toHaveBeenCalled();
  },
);
