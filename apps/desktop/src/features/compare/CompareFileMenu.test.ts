import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { reactive } from "vue";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import CompareView from "./CompareView.vue";
import PathTreeList from "@/components/files/PathTreeList.vue";
import { useCompareStore } from "@/stores/compareStore";

const m = vi.hoisted(() => ({
  ws: {} as any,
  layout: {} as any,
  diffRefs: vi.fn(),
  diff: vi.fn(),
  history: vi.fn(),
  copy: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => m.layout }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({ openRevDiff: m.diff }) }));
vi.mock("@/stores/historyStore", () => ({
  useHistoryStore: () => ({ openFileHistory: m.history }),
}));
vi.mock("@/lib/clipboard", () => ({ writeClipboardText: m.copy }));
vi.mock("@/composables/useToast", () => ({ toast: m.toast }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));

enableAutoUnmount(afterEach);
let pinia: ReturnType<typeof createPinia>;
const file = { path: "new.txt", origPath: "old.txt", status: "R" };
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
  m.ws = reactive({
    repoPath: "A",
    repoId: "A",
    isRepo: true,
    generation: 1,
    navigationToken() {
      return this.generation;
    },
  });
  m.layout = reactive({ activeEditorKind: "compare", bottomMaximized: false });
  m.diffRefs.mockImplementation(async ({ left, right }) => ({
    left,
    right,
    files: [file, { path: "same.txt", origPath: null, status: "M" }],
  }));
  m.diff.mockImplementation(async () => {
    m.layout.activeEditorKind = "diff";
  });
  m.copy.mockResolvedValue(undefined);
});
afterEach(() => {
  disposePinia(pinia);
  vi.unstubAllGlobals();
});
async function setup() {
  const store = useCompareStore(),
    tab = (await store.compareVersions("left", "right"))!;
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
  const row = () =>
    view
      .getComponent(PathTreeList)
      .findAll<HTMLElement>('[role="treeitem"]')
      .find((r) => r.text().includes("new.txt"))!;
  return { store, tab, view, row };
}
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const command = (key: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) =>
    b.textContent?.includes(key),
  )!;

it("right-click stays on the comparison without opening a diff", async () => {
  const { row } = await setup();
  await row().trigger("contextmenu", { clientX: 20, clientY: 30 });
  expect(m.diff).not.toHaveBeenCalled();
  expect(m.layout.activeEditorKind).toBe("compare");
});
it("right-click exposes explicit file commands", async () => {
  const { row } = await setup();
  await row().trigger("contextmenu");
  await flushPromises();
  expect(menu()).not.toBeNull();
  expect(menu()!.textContent).toContain("actions.showDiff");
  expect(menu()!.textContent).toContain("history.showHistory");
  expect(menu()!.textContent).toContain("commitTw.copyRelativePath");
});
it.each(["click", "dblclick"])("preserves normal %s opening", async (kind) => {
  const { row } = await setup();
  await row().trigger(kind);
  expect(m.diff).toHaveBeenCalledExactlyOnceWith("new.txt", "left", "right", "old.txt");
});
it("folder context does not open a file", async () => {
  const { tab, view } = await setup();
  tab.files = [{ ...file, path: "dir/new.txt" }];
  await flushPromises();
  await view.getComponent(PathTreeList).findAll('[role="treeitem"]')[0]!.trigger("contextmenu");
  expect(m.diff).not.toHaveBeenCalled();
  expect(menu()).toBeNull();
});

it.each(["diff", "history", "copy"] as const)(
  "runs the explicit %s command for the captured rename",
  async (action) => {
    const { row } = await setup();
    await row().trigger("contextmenu");
    await flushPromises();
    const keys = {
      diff: "actions.showDiff",
      history: "history.showHistory",
      copy: "commitTw.copyRelativePath",
    };
    command(keys[action]).click();
    await flushPromises();
    expect(menu()).toBeNull();
    if (action === "diff")
      expect(m.diff).toHaveBeenCalledExactlyOnceWith("new.txt", "left", "right", "old.txt");
    else expect(m.diff).not.toHaveBeenCalled();
    if (action === "history") expect(m.history).toHaveBeenCalledExactlyOnceWith("new.txt");
    if (action === "copy") {
      expect(m.copy).toHaveBeenCalledExactlyOnceWith("new.txt");
      expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: "commitTw.copiedPath" });
    }
  },
);

it.each(["ContextMenu", "F10"])(
  "opens with %s and Escape returns to the same file",
  async (key) => {
    const { row, view } = await setup();
    row().element.focus();
    await row().trigger("keydown", { key, shiftKey: key === "F10" });
    await flushPromises();
    expect(menu()).not.toBeNull();
    expect(m.diff).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(command("actions.showDiff"));
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    await flushPromises();
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(
      view.getComponent(PathTreeList).get('[role="tree"]').element,
    );
    expect(document.activeElement?.getAttribute("aria-activedescendant")).toBe(
      row().attributes("id"),
    );
  },
);

it("navigates and activates the menu with arrows and Enter", async () => {
  const { row } = await setup();
  await row().trigger("contextmenu");
  await flushPromises();
  command("actions.showDiff").dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
  );
  expect(document.activeElement).toBe(command("history.showHistory"));
  document.activeElement!.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
  );
  await flushPromises();
  expect(m.history).toHaveBeenCalledExactlyOnceWith("new.txt");
  expect(menu()).toBeNull();
});

it.each(["reload", "swap", "close", "navigation", "replacement", "tab"])(
  "invalidates the menu immediately on %s",
  async (change) => {
    const { store, tab, view, row } = await setup();
    await row().trigger("contextmenu");
    await flushPromises();
    const old = command("actions.showDiff");
    let pending: Promise<unknown> | undefined;
    if (change === "reload") pending = store.reload(tab);
    if (change === "swap") pending = store.swap(tab.id);
    if (change === "close") store.closeTab(tab.id);
    if (change === "navigation") ++m.ws.generation;
    if (change === "replacement") tab.files = [{ ...file }];
    if (change === "tab") {
      const other = (await store.compareVersions("other", "target"))!;
      await view.setProps({ tabId: other.id });
    }
    old.click();
    await pending;
    await flushPromises();
    expect(m.diff).not.toHaveBeenCalled();
    expect(menu()).toBeNull();
  },
);

it("reports copy failure without a false success", async () => {
  const { row } = await setup();
  m.copy.mockRejectedValueOnce(new Error("clipboard denied"));
  await row().trigger("contextmenu");
  await flushPromises();
  command("commitTw.copyRelativePath").click();
  await flushPromises();
  expect(m.toast).toHaveBeenCalledExactlyOnceWith({
    title: "log.failed",
    description: "clipboard denied",
  });
  expect(menu()).toBeNull();
});

it.each(["navigation", "unmount"])(
  "does not publish late copy feedback after %s",
  async (change) => {
    const { row, view } = await setup();
    let reject!: (e: Error) => void;
    m.copy.mockReturnValueOnce(
      new Promise((_resolve, no) => {
        reject = no;
      }),
    );
    await row().trigger("contextmenu");
    await flushPromises();
    command("commitTw.copyRelativePath").click();
    await flushPromises();
    if (change === "navigation") ++m.ws.generation;
    else view.unmount();
    reject(new Error("late failure"));
    await flushPromises();
    expect(m.toast).not.toHaveBeenCalled();
  },
);

it("does not use a command from the previously closed menu", async () => {
  const { row } = await setup();
  await row().trigger("contextmenu");
  await flushPromises();
  const old = command("actions.showDiff");
  menu()!.parentElement!.click();
  await flushPromises();
  await row().trigger("contextmenu");
  await flushPromises();
  old.click();
  expect(m.diff).not.toHaveBeenCalled();
  expect(menu()).not.toBeNull();
});

it("does not open a menu for stale file metadata", async () => {
  const { view } = await setup();
  view
    .getComponent(PathTreeList)
    .vm.$emit("context", { file: { ...file, origPath: "wrong.txt" }, x: 0, y: 0 });
  await flushPromises();
  expect(menu()).toBeNull();
  expect(m.diff).not.toHaveBeenCalled();
});

it.each(["navigation", "unmount", "replacement", "new-copy"])(
  "finishes the old handler on %s while the clipboard remains pending",
  async (change) => {
    const { row, view, tab } = await setup();
    let reject!: (reason: Error) => void;
    m.copy.mockReturnValueOnce(
      new Promise((_yes, no) => {
        reject = no;
      }),
    );
    await row().trigger("contextmenu");
    await flushPromises();
    // Observe the actual menu command's completion, without resolving its
    // external clipboard request. A closed view must not stay in that chain.
    const pending = (command("commitTw.copyRelativePath") as any).__vnode.props.onClick();
    let done = false;
    void pending.then(() => {
      done = true;
    });
    await flushPromises();
    expect(done).toBe(false);
    if (change === "navigation") ++m.ws.generation;
    if (change === "unmount") view.unmount();
    if (change === "replacement") tab.files = [{ ...file }];
    if (change === "new-copy") {
      await row().trigger("contextmenu");
      await flushPromises();
      command("commitTw.copyRelativePath").click();
    }
    await flushPromises();
    expect(done).toBe(true);
    const noticeCount = m.toast.mock.calls.length;
    expect(noticeCount).toBe(change === "new-copy" ? 1 : 0);
    if (change === "new-copy")
      expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: "commitTw.copiedPath" });
    reject(new Error("late clipboard failure"));
    await flushPromises();
    expect(m.toast).toHaveBeenCalledTimes(noticeCount);
  },
);
