import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { reactive } from "vue";
import { EditorView } from "@codemirror/view";
import { redo, undo } from "@codemirror/commands";
import { EditorSelection } from "@codemirror/state";
import FileViewer from "./FileViewer.vue";
import KeymapPanel from "@/features/settings/KeymapPanel.vue";
import { useFileViewerStore } from "@/stores/fileViewerStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { beginWorktreeRestore } from "@/stores/worktreeRestoreEditors";
import { bootstrapActions, getAction, runAction } from "@/actions";
import {
  findActionIdByEvent,
  setKeymapOverridesProvider,
  type KeymapOverrides,
} from "@/actions/keymap";
import { i18n } from "@/i18n";

const mocks = vi.hoisted(() => ({
  fsReadFile: vi.fn(),
  fsWriteFile: vi.fn(),
  diffFile: vi.fn(),
  fileWriteWorktree: vi.fn(),
  workspace: {} as any,
  layout: {} as any,
  changes: { refresh: vi.fn() },
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => mocks.layout }));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => mocks.changes }));
vi.mock("@/stores/conflictsStore", () => ({
  useConflictsStore: () => ({ busy: false, mergeTabs: [] }),
}));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn() }));

const commands = [
  ["Editor.SelectNextOccurrence", { key: "d", ctrlKey: true }, "alpha\nbeta\ngamma"],
  ["Editor.ToggleLineComment", { key: "/", ctrlKey: true }, "// alpha\nbeta\ngamma"],
  ["Editor.MoveLineUp", { key: "ArrowUp", altKey: true }, "beta\nalpha\ngamma"],
  ["Editor.MoveLineDown", { key: "ArrowDown", altKey: true }, "alpha\ngamma\nbeta"],
  [
    "Editor.CopyLineUp",
    { key: "ArrowUp", altKey: true, shiftKey: true },
    "alpha\nbeta\nbeta\ngamma",
  ],
  [
    "Editor.CopyLineDown",
    { key: "ArrowDown", altKey: true, shiftKey: true },
    "alpha\nbeta\nbeta\ngamma",
  ],
  ["Editor.DeleteLine", { key: "k", ctrlKey: true, shiftKey: true }, "alpha\ngamma"],
] as const;
let overrides: KeymapOverrides;
let release: (() => void) | undefined;
enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  const modifier = KeyboardEvent.prototype.getModifierState;
  vi.spyOn(KeyboardEvent.prototype, "getModifierState").mockImplementation(function (
    this: KeyboardEvent,
    name,
  ) {
    return name === "AltGraph" ? false : modifier.call(this, name);
  });
  setActivePinia(createPinia());
  mocks.workspace = reactive({
    repoPath: "repo-A",
    repoId: "repo-A",
    isRepo: true,
    navigationToken: () => 1,
  });
  mocks.layout = reactive({ activeEditorKind: "welcome" });
  mocks.fsReadFile.mockResolvedValue("alpha\nbeta\ngamma");
  mocks.diffFile.mockResolvedValue({ rightText: "alpha\nbeta\ngamma", hunks: [] });
  i18n.global.locale.value = "zh-CN";
  bootstrapActions();
  overrides = {};
  release = setKeymapOverridesProvider(() => overrides);
});
afterEach(() => {
  release?.();
  vi.restoreAllMocks();
});

async function fixture() {
  const store = useFileViewerStore();
  await store.open("sample.ts");
  const wrapper = mount(FileViewer, {
    attachTo: document.body,
    props: { tabId: store.activeId! },
    global: { plugins: [i18n] },
  });
  await flushPromises();
  const view = EditorView.findFromDOM(wrapper.get(".cm-editor").element as HTMLElement)!;
  return { store, wrapper, view };
}
function key(view: EditorView, init: KeyboardEventInit, target: HTMLElement = view.contentDOM) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}
const context = { repoIds: [], selection: {}, source: "palette" as const, place: "test" };

it("formats from a localized menu, reports errors, and lets the user cancel or retry", async () => {
  const workers: any[] = [];
  vi.stubGlobal(
    "Worker",
    class {
      onmessage: ((event: any) => void) | null = null;
      onerror = null;
      onmessageerror = null;
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        workers.push(this);
      }
    },
  );
  try {
    const { wrapper, view, store } = await fixture();
    await wrapper.get(".cm-content").trigger("contextmenu");
    const menu = () =>
      document.querySelector<HTMLButtonElement>('[data-editor-action="formatDocument"]')!;
    expect(menu().textContent).toContain("格式化文档");
    menu().click();
    await flushPromises();
    expect(wrapper.get("[data-format-status]").text()).toContain("正在格式化");
    await wrapper.get(".cm-content").trigger("contextmenu");
    expect(menu().disabled).toBe(true);
    workers[0].onmessage({ data: { error: "Invalid syntax" } });
    await flushPromises();
    expect(wrapper.get('[data-format-status][role="alert"]').text()).toContain("Invalid syntax");
    expect(store.tabs[0]!.dirty).toBe(false);
    menu().click();
    await flushPromises();
    await wrapper.get("[data-format-dismiss]").trigger("click");
    expect(workers[1].terminate).toHaveBeenCalledOnce();
    expect(wrapper.find("[data-format-status]").exists()).toBe(false);
    expect(view.state.doc.toString()).toBe("alpha\nbeta\ngamma");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("rebinds or disables formatting immediately and blocks it during restore", async () => {
  const workers: any[] = [];
  vi.stubGlobal(
    "Worker",
    class {
      onmessage: ((event: any) => void) | null = null;
      onerror = null;
      onmessageerror = null;
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        workers.push(this);
      }
    },
  );
  try {
    const { view, store } = await fixture();
    overrides = { "Editor.FormatDocument": [] };
    key(view, { key: "l", ctrlKey: true, altKey: true });
    expect(workers).toHaveLength(0);
    overrides = { "Editor.FormatDocument": ["mod+9"] };
    expect(key(view, { key: "9", ctrlKey: true }).defaultPrevented).toBe(true);
    expect(workers).toHaveLength(1);
    workers[0].onmessage({ data: { text: "alpha\n  beta\n  gamma" } });
    expect(store.tabs[0]!.dirty).toBe(true);
    expect(undo(view)).toBe(true);
    expect(store.tabs[0]!.dirty).toBe(false);
    const lock = beginWorktreeRestore("repo-A", ["sample.ts"]);
    try {
      await flushPromises();
      key(view, { key: "9", ctrlKey: true });
      expect(workers).toHaveLength(1);
    } finally {
      lock.release();
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(commands)(
  "rebinds %s live and removes the old built-in fallback",
  async (id, original, expected) => {
    const { view } = await fixture();
    const anchor =
      id === "Editor.ToggleLineComment" || id === "Editor.SelectNextOccurrence" ? 1 : 7;
    view.dispatch({ selection: { anchor } });
    overrides = { [id]: ["mod+alt+9"] };
    key(view, original);
    expect(view.state.doc.toString()).toBe("alpha\nbeta\ngamma");
    expect(view.state.selection.main.empty).toBe(true);
    expect(key(view, { key: "9", ctrlKey: true, altKey: true }).defaultPrevented).toBe(true);
    expect(view.state.doc.toString()).toBe(expected);
    if (id === "Editor.SelectNextOccurrence")
      expect(
        view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to),
      ).toBe("alpha");
    else {
      expect(undo(view)).toBe(true);
      expect(view.state.doc.toString()).toBe("alpha\nbeta\ngamma");
    }
    expect(getAction(id)).toBeDefined();
  },
);

it.each(commands)(
  "disables and restores the default binding for %s",
  async (id, init, expected) => {
    const { view } = await fixture();
    const anchor =
      id === "Editor.ToggleLineComment" || id === "Editor.SelectNextOccurrence" ? 1 : 7;
    view.dispatch({ selection: { anchor } });
    overrides = { [id]: [] };
    key(view, init);
    expect(view.state.doc.toString()).toBe("alpha\nbeta\ngamma");
    expect(view.state.selection.main.empty).toBe(true);
    overrides = {};
    key(view, init);
    expect(view.state.doc.toString()).toBe(expected);
    if (id === "Editor.SelectNextOccurrence") expect(view.state.selection.main.empty).toBe(false);
  },
);

it("exposes all seven localized commands in Keymap and records a custom binding", async () => {
  const draft = useSettingsStore().emptySettings();
  const wrapper = mount(KeymapPanel, { props: { draft }, global: { plugins: [i18n] } });
  for (const [id] of commands) expect(wrapper.find(`[data-action-id="${id}"]`).exists()).toBe(true);
  const row = wrapper.get('[data-action-id="Editor.ToggleLineComment"]');
  expect(row.text()).toContain("切换行注释");
  await row.get("[data-keymap-rebind]").trigger("click");
  await row
    .get("[data-keymap-recorder]")
    .trigger("keydown", { key: "9", ctrlKey: true, altKey: true });
  expect(wrapper.emitted("patch")?.[0]?.[0]).toEqual({ "Editor.ToggleLineComment": ["mod+alt+9"] });
});

it("keeps Ctrl+D and Ctrl+Shift+K contextual and protects search-panel inputs", async () => {
  const { view } = await fixture();
  const outside = new KeyboardEvent("keydown", { key: "d", ctrlKey: true });
  expect(findActionIdByEvent(outside)).toBe("Diff.ShowDiff");
  const push = new KeyboardEvent("keydown", { key: "k", ctrlKey: true, shiftKey: true });
  expect(findActionIdByEvent(push)).toBe("Git.Push");
  key(view, { key: "f", ctrlKey: true });
  const search = view.dom.querySelector<HTMLInputElement>('input[name="search"]')!;
  expect(search).not.toBeNull();
  const doc = view.state.doc;
  key(view, { key: "k", ctrlKey: true, shiftKey: true }, search);
  expect(view.state.doc).toBe(doc);
});

it("runs palette commands on the active file and releases the target on unmount", async () => {
  const { view, wrapper } = await fixture();
  view.focus();
  await runAction("Editor.ToggleLineComment", context);
  expect(view.state.doc.toString()).toBe("// alpha\nbeta\ngamma");
  wrapper.unmount();
  expect(getAction("Editor.ToggleLineComment")!.enabled!(context)).toBe(false);
});

it("blocks writing commands during restore and permits them again afterward", async () => {
  const { view } = await fixture();
  const restore = beginWorktreeRestore("repo-A", ["sample.ts"]);
  try {
    await flushPromises();
    view.focus();
    const doc = view.state.doc;
    for (const [id, init] of commands.slice(1)) {
      key(view, init);
      await runAction(id, context);
      expect(view.state.doc).toBe(doc);
    }
  } finally {
    restore.release();
  }
  await flushPromises();
  key(view, { key: "/", ctrlKey: true });
  expect(view.state.doc.toString()).toBe("// alpha\nbeta\ngamma");
});

it.each([{ isComposing: true }, { keyCode: 229 }, { repeat: true }])(
  "ignores unsafe shortcut input %j",
  async (flags) => {
    const { view } = await fixture();
    const doc = view.state.doc;
    key(view, { key: "/", ctrlKey: true, ...flags });
    expect(view.state.doc).toBe(doc);
  },
);

it("rejects ambiguous imported bindings and uses a renamed file's comment syntax", async () => {
  const { view, store } = await fixture();
  overrides = { "Editor.Find": ["mod+/"] };
  const doc = view.state.doc;
  key(view, { key: "/", ctrlKey: true });
  expect(view.state.doc).toBe(doc);
  expect(view.dom.querySelector('input[name="search"]')).toBeNull();
  overrides = {};
  store.tabs[0]!.path = "sample.py";
  key(view, { key: "/", ctrlKey: true });
  expect(view.state.doc.toString()).toBe("# alpha\nbeta\ngamma");
});

it("does not release a newer active file when an older editor is destroyed", async () => {
  const first = await fixture();
  first.view.focus();
  await first.store.open("second.ts");
  const wrapper = mount(FileViewer, {
    attachTo: document.body,
    props: { tabId: first.store.activeId! },
    global: { plugins: [i18n] },
  });
  await flushPromises();
  const second = EditorView.findFromDOM(wrapper.get(".cm-editor").element as HTMLElement)!;
  second.focus();
  first.wrapper.unmount();
  await runAction("Editor.ToggleLineComment", context);
  expect(second.state.doc.toString()).toBe("// alpha\nbeta\ngamma");
  wrapper.unmount();
  expect(getAction("Editor.ToggleLineComment")!.enabled!(context)).toBe(false);
});

it.each([false, true].flatMap((bom) => [false, true].map((down) => ({ bom, down }))))(
  "keeps boundary cursors through the registered move shortcut %j",
  async ({ bom, down }) => {
    const prefix = bom ? "\uFEFF" : "";
    mocks.fsReadFile.mockResolvedValue(prefix + "alpha\nbeta\ngamma");
    const { view, store } = await fixture();
    const offset = prefix.length;
    view.dispatch({
      selection: EditorSelection.create(
        [EditorSelection.cursor(1 + offset), EditorSelection.cursor(12 + offset)],
        1,
      ),
    });
    key(view, { key: down ? "ArrowDown" : "ArrowUp", altKey: true });
    const expected = prefix + (down ? "beta\nalpha\ngamma" : "alpha\ngamma\nbeta");
    expect(view.state.doc.toString()).toBe(expected);
    expect(view.state.selection.ranges).toHaveLength(2);
    expect(view.state.selection.mainIndex).toBe(1);
    await store.save(store.activeId!);
    expect(mocks.fileWriteWorktree).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: expected }),
    );
  },
);

it.each([
  ["first line down", { key: "ArrowDown", altKey: true }, 2, "\uFEFFbeta\nalpha\ngamma"],
  ["second line up", { key: "ArrowUp", altKey: true }, 8, "\uFEFFbeta\nalpha\ngamma"],
  [
    "copy first line up",
    { key: "ArrowUp", altKey: true, shiftKey: true },
    2,
    "\uFEFFalpha\nalpha\nbeta\ngamma",
  ],
  [
    "copy first line down",
    { key: "ArrowDown", altKey: true, shiftKey: true },
    2,
    "\uFEFFalpha\nalpha\nbeta\ngamma",
  ],
  ["delete first line", { key: "k", ctrlKey: true, shiftKey: true }, 2, "\uFEFFbeta\ngamma"],
  ["delete middle line", { key: "k", ctrlKey: true, shiftKey: true }, 8, "\uFEFFalpha\ngamma"],
] as const)(
  "retains the file BOM on %s through save, undo and redo",
  async (_label, init, anchor, expected) => {
    const original = "\uFEFFalpha\nbeta\ngamma";
    mocks.fsReadFile.mockResolvedValue(original);
    const { view, store } = await fixture();
    view.dispatch({ selection: { anchor } });
    key(view, init);
    expect(view.state.doc.toString()).toBe(expected);
    await store.save(store.activeId!);
    expect(mocks.fileWriteWorktree).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: expected }),
    );
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(original);
    await store.save(store.activeId!);
    expect(mocks.fileWriteWorktree).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: original }),
    );
    expect(redo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(expected);
  },
);
