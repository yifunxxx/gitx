import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { reactive } from "vue";
import { EditorView } from "@codemirror/view";
import { foldedRanges } from "@codemirror/language";
import FileViewer from "./FileViewer.vue";
import { useFileViewerStore } from "@/stores/fileViewerStore";
import { beginWorktreeRestore } from "@/stores/worktreeRestoreEditors";
import { bootstrapActions, getAction, runAction } from "@/actions";
import { setKeymapOverridesProvider, type KeymapOverrides } from "@/actions/keymap";
import { i18n } from "@/i18n";

const m = vi.hoisted(() => ({
  fsReadFile: vi.fn(),
  diffFile: vi.fn(),
  workspace: {} as any,
  layout: {} as any,
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => m.workspace }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => m.layout }));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => ({ refresh: vi.fn() }) }));
vi.mock("@/stores/conflictsStore", () => ({
  useConflictsStore: () => ({ busy: false, mergeTabs: [] }),
}));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn() }));

const source = '{\n  "nested": {\n    "value": 1\n  }\n}';
let overrides: KeymapOverrides;
let release: () => void;
enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  setActivePinia(createPinia());
  m.workspace = reactive({
    repoPath: "repo-A",
    repoId: "repo-A",
    isRepo: true,
    navigationToken: () => 1,
  });
  m.layout = reactive({ activeEditorKind: "welcome" });
  m.diffFile.mockResolvedValue({ rightText: source, hunks: [] });
  m.fsReadFile.mockResolvedValue(source);
  i18n.global.locale.value = "zh-CN";
  bootstrapActions();
  overrides = {};
  release = setKeymapOverridesProvider(() => overrides);
});
afterEach(() => {
  release();
  vi.restoreAllMocks();
});

async function fixture() {
  const store = useFileViewerStore();
  await store.open("sample.json");
  const tab = store.tabs[0]!;
  const wrapper = mount(FileViewer, {
    attachTo: document.body,
    props: { tabId: tab.id },
    global: { plugins: [i18n] },
  });
  await flushPromises();
  const view = () => EditorView.findFromDOM(wrapper.get(".cm-editor").element as HTMLElement)!;
  return { store, tab, wrapper, view };
}
function key(view: EditorView, init: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  view.contentDOM.dispatchEvent(event);
  return event;
}
const foldKey = { key: "_", code: "Minus", ctrlKey: true, shiftKey: true };
const unfoldKey = { key: "+", code: "Equal", ctrlKey: true, shiftKey: true };

it("folds from the gutter and expands without changing the saved document", async () => {
  const { wrapper, view, tab } = await fixture();
  await vi.waitFor(() =>
    expect(wrapper.findAll(".cm-foldGutter .cm-gutterElement").length).toBeGreaterThan(1),
  );
  const marker = wrapper.find('.cm-foldGutter [title="折叠代码块"]');
  await marker.trigger("click");
  expect(foldedRanges(view().state).size).toBeGreaterThan(0);
  expect(tab.dirty).toBe(false);
  expect(tab.text).toBe(source);
  key(view(), unfoldKey);
  expect(foldedRanges(view().state).size).toBe(0);
});

it("folds every nested block with the main-keyboard shortcut and restores all", async () => {
  const { view, tab } = await fixture();
  expect(key(view(), foldKey).defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(foldedRanges(view().state).size).toBe(2));
  expect(tab.dirty).toBe(false);
  expect(key(view(), unfoldKey).defaultPrevented).toBe(true);
  expect(foldedRanges(view().state).size).toBe(0);
});

it("supports live rebind, disabling, and the registered palette action", async () => {
  const { view } = await fixture();
  overrides = { "Editor.FoldAll": [] };
  key(view(), foldKey);
  await flushPromises();
  expect(foldedRanges(view().state).size).toBe(0);
  overrides = { "Editor.FoldAll": ["mod+9"] };
  key(view(), { key: "9", ctrlKey: true });
  await vi.waitFor(() => expect(foldedRanges(view().state).size).toBe(2));
  view().focus();
  expect(getAction("Editor.UnfoldAll")).toBeDefined();
  await runAction("Editor.UnfoldAll", {
    repoIds: [],
    selection: {},
    source: "palette",
    place: "test",
  });
  expect(foldedRanges(view().state).size).toBe(0);
});

it("keeps folds across file switches and opens a requested location inside a fold", async () => {
  const { store, tab, wrapper, view } = await fixture();
  key(view(), foldKey);
  await vi.waitFor(() => expect(foldedRanges(view().state).size).toBe(2));
  await store.open("other.json");
  await wrapper.setProps({ tabId: store.activeId! });
  expect(foldedRanges(view().state).size).toBe(0);
  await wrapper.setProps({ tabId: tab.id });
  expect(foldedRanges(view().state).size).toBe(2);
  await store.open("sample.json", { folderPath: "repo-A", line: 3, column: 5 });
  await flushPromises();
  expect(view().state.selection.main.head).toBe(view().state.doc.line(3).from + 4);
  expect(foldedRanges(view().state).size).toBe(0);
});

it("offers localized context actions while a file is temporarily read-only", async () => {
  const { wrapper, view, tab } = await fixture();
  const lock = beginWorktreeRestore("repo-A", [tab.path]);
  try {
    await flushPromises();
    await wrapper.get(".cm-content").trigger("contextmenu");
    const button = document.querySelector<HTMLButtonElement>('[data-editor-action="foldAll"]')!;
    expect(button.textContent).toContain("全部折叠");
    expect(button.disabled).toBe(false);
    button.click();
    await vi.waitFor(() => expect(foldedRanges(view().state).size).toBe(2));
    expect(tab.dirty).toBe(false);
  } finally {
    lock.release();
  }
});
