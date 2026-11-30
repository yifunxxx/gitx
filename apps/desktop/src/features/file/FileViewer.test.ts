import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick, reactive } from "vue";
import { EditorView } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { undo } from "@codemirror/commands";
import FileViewer from "./FileViewer.vue";
import { useFileViewerStore } from "@/stores/fileViewerStore";

const mocks = vi.hoisted(() => ({
  diffFile: vi.fn(),
  fileWriteWorktree: vi.fn(),
  workspace: {} as any,
  layout: {} as any,
  changes: { refresh: vi.fn() },
  toast: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => mocks.layout }));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => mocks.changes }));
vi.mock("@/composables/useToast", () => ({ toast: mocks.toast }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock("vue-i18n", async (original) => ({
  ...(await original<typeof import("vue-i18n")>()),
  useI18n: () => ({ t: (key: string) => key }),
}));

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.resetAllMocks();
  setActivePinia(createPinia());
  mocks.workspace = reactive({
    repoPath: "repo-A",
    repoId: "repo-A",
    isRepo: true,
    navigationToken: () => 1,
  });
  mocks.layout = reactive({ activeEditorKind: "welcome" });
  mocks.fileWriteWorktree.mockResolvedValue(null);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      readText: vi.fn(async () => "pasted"),
      writeText: vi.fn(async () => {}),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

function deferred() {
  let resolve!: (value: any) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<any>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const result = (text: string) => ({ rightText: text, hunks: [] });
const editor = (wrapper: ReturnType<typeof mount>) =>
  EditorView.findFromDOM(wrapper.get(".cm-editor").element as HTMLElement)!;

it("renders the first asynchronous file result after the loading host is replaced", async () => {
  const response = deferred();
  mocks.diffFile.mockReturnValue(response.promise);
  const store = useFileViewerStore();
  const pending = store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  expect(wrapper.text()).toContain("Loading");
  expect(wrapper.find(".cm-editor").exists()).toBe(false);
  response.resolve(result("base\nworking\n"));
  await pending;
  await flushPromises();
  expect(wrapper.text()).not.toContain("Loading");
  expect(editor(wrapper).state.doc.toString()).toBe("base\nworking\n");
  expect(wrapper.findAll(".cm-editor")).toHaveLength(1);
});

it("displays an asynchronous load failure instead of a blank document", async () => {
  const response = deferred();
  mocks.diffFile.mockReturnValue(response.promise);
  const store = useFileViewerStore();
  const pending = store.open("missing.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  response.reject(new Error("missing file"));
  await pending;
  await flushPromises();
  expect(editor(wrapper).state.doc.toString()).toContain("missing file");
});

it("renders cached empty files and releases each editor when switching through a loading file", async () => {
  mocks.diffFile.mockResolvedValueOnce(result(""));
  const store = useFileViewerStore();
  await store.open("empty.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await nextTick();
  const first = editor(wrapper);
  expect(first.state.doc.length).toBe(0);
  const firstDestroy = vi.spyOn(first, "destroy");

  const response = deferred();
  mocks.diffFile.mockReturnValueOnce(response.promise);
  const pending = store.open("later.txt");
  await wrapper.setProps({ tabId: store.activeId! });
  expect(wrapper.text()).toContain("Loading");
  expect(firstDestroy).toHaveBeenCalledOnce();
  response.resolve(result("later"));
  await pending;
  await flushPromises();
  const second = editor(wrapper);
  expect(second.state.doc.toString()).toBe("later");
  const secondDestroy = vi.spyOn(second, "destroy");
  wrapper.unmount();
  expect(firstDestroy).toHaveBeenCalledOnce();
  expect(secondDestroy).toHaveBeenCalledOnce();
});

it("clears repository-specific file tabs and ignores an old response after A → B → A", async () => {
  const old = deferred();
  mocks.diffFile.mockReturnValueOnce(old.promise);
  const store = useFileViewerStore();
  const pending = store.open("a.txt");
  mocks.workspace.repoPath = "repo-B";
  expect(store.tabs).toEqual([]);
  expect(store.activeId).toBeNull();
  mocks.workspace.repoPath = "repo-A";
  mocks.diffFile.mockResolvedValueOnce(result("current"));
  await store.open("a.txt");
  old.resolve(result("obsolete"));
  await pending;
  expect(store.tabs).toHaveLength(1);
  expect(store.tabs[0]!.text).toBe("current");
});

it("does not overwrite a reopened file with the closed tab's late response", async () => {
  const old = deferred();
  mocks.diffFile.mockReturnValueOnce(old.promise);
  const store = useFileViewerStore();
  const pending = store.open("a.txt");
  store.closeTab(store.activeId!);
  mocks.diffFile.mockResolvedValueOnce(result("reopened"));
  await store.open("a.txt");
  old.resolve(result("closed"));
  await pending;
  expect(store.tabs).toHaveLength(1);
  expect(store.tabs[0]!.text).toBe("reopened");
});

it("marks the tab dirty after edits and clears dirty when restored to baseline", async () => {
  mocks.diffFile.mockResolvedValueOnce(result("base\n"));
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await nextTick();
  const cm = editor(wrapper);
  expect(cm.state.facet(EditorState.readOnly)).toBe(false);
  expect(cm.contentDOM.getAttribute("contenteditable")).toBe("true");
  cm.dispatch({
    changes: { from: 0, to: cm.state.doc.length, insert: "edited\n" },
  });
  await flushPromises();
  expect(store.tabs[0]!.dirty).toBe(true);
  expect(store.tabs[0]!.text).toBe("edited\n");
  cm.dispatch({
    changes: { from: 0, to: cm.state.doc.length, insert: "base\n" },
  });
  await flushPromises();
  expect(store.tabs[0]!.dirty).toBe(false);
});

it("writes through Ctrl/Cmd+S path, clears dirty, and refreshes Changes", async () => {
  mocks.diffFile
    .mockResolvedValueOnce(result("base\n"))
    .mockResolvedValueOnce({ rightText: "saved\n", hunks: [] });
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, {
    props: { tabId: store.activeId! },
    attachTo: document.body,
  });
  await nextTick();
  const cm = editor(wrapper);
  cm.dispatch({
    changes: { from: 0, to: cm.state.doc.length, insert: "saved\n" },
  });
  await flushPromises();
  expect(store.tabs[0]!.dirty).toBe(true);
  expect(await store.save(store.activeId)).toBe(true);
  expect(mocks.fileWriteWorktree).toHaveBeenCalledExactlyOnceWith({
    repoId: "repo-A",
    path: "repo-A",
    filePath: "a.txt",
    content: "saved\n",
  });
  expect(store.tabs[0]!.dirty).toBe(false);
  expect(store.tabs[0]!.baseline).toBe("saved\n");
  expect(mocks.changes.refresh).toHaveBeenCalledOnce();
});

it("offers Cut/Copy on a selection and Save/Undo on empty editor chrome", async () => {
  mocks.diffFile.mockResolvedValueOnce(result("hello\n"));
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, {
    props: { tabId: store.activeId! },
    attachTo: document.body,
  });
  await nextTick();
  const cm = editor(wrapper);
  cm.dispatch({ selection: { anchor: 0, head: 5 } });
  await wrapper.get("[data-file-viewer-host]").trigger("contextmenu", { clientX: 20, clientY: 30 });
  await flushPromises();
  const selected = document.querySelector('[role="menu"]')!;
  expect(selected.textContent).toContain("editor.cut");
  expect(selected.textContent).toContain("editor.copy");
  expect(selected.textContent).toContain("editor.save");
  selected.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await flushPromises();

  cm.dispatch({
    changes: { from: 0, to: cm.state.doc.length, insert: "edited\n" },
    selection: { anchor: 0 },
  });
  await flushPromises();
  await wrapper.get("[data-file-viewer-host]").trigger("contextmenu", { clientX: 24, clientY: 36 });
  await flushPromises();
  const empty = document.querySelector('[role="menu"]')!;
  expect(empty.textContent).not.toContain("editor.cut");
  expect(empty.textContent).toContain("editor.paste");
  expect(empty.textContent).toContain("editor.undo");
  expect(empty.textContent).toContain("editor.save");
  const save = Array.from(empty.querySelectorAll('[role="menuitem"]')).find((item) =>
    item.textContent?.includes("editor.save"),
  ) as HTMLButtonElement;
  expect(save.disabled).toBe(false);
  save.click();
  await flushPromises();
  expect(mocks.fileWriteWorktree).toHaveBeenCalledOnce();
  expect(store.tabs[0]!.dirty).toBe(false);
});

it("retains edits made during a save and gutter refresh, and saves them on the next request", async () => {
  const write = deferred();
  const refresh = deferred();
  mocks.diffFile.mockResolvedValueOnce(result("base\n")).mockReturnValueOnce(refresh.promise);
  mocks.fileWriteWorktree.mockReturnValueOnce(write.promise);
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  const cm = editor(wrapper);
  cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: "saved\n" } });
  const saving = store.save(store.activeId);
  cm.dispatch({ changes: { from: cm.state.doc.length, insert: "during write\n" } });
  expect(store.tabs[0]!.text).toBe("saved\nduring write\n");
  expect(await store.save(store.activeId)).toBe(false);
  expect(mocks.fileWriteWorktree).toHaveBeenCalledOnce();
  write.resolve(null);
  await flushPromises();
  expect(store.tabs[0]!.baseline).toBe("saved\n");
  expect(store.tabs[0]!.dirty).toBe(true);
  cm.dispatch({ changes: { from: cm.state.doc.length, insert: "during refresh\n" } });
  refresh.resolve(result("saved\n"));
  await saving;
  await flushPromises();
  expect(editor(wrapper)).toBe(cm);
  expect(cm.state.doc.toString()).toBe("saved\nduring write\nduring refresh\n");
  expect(store.tabs[0]!.dirty).toBe(true);
  mocks.diffFile.mockResolvedValueOnce(result(store.tabs[0]!.text));
  expect(await store.save(store.activeId)).toBe(true);
  expect(mocks.fileWriteWorktree.mock.calls[1]![0].content).toBe(
    "saved\nduring write\nduring refresh\n",
  );
  expect(store.tabs[0]!.dirty).toBe(false);
});

it("retains the editor, selection and undo history when saved highlights refresh", async () => {
  mocks.diffFile.mockResolvedValueOnce(result("base\n")).mockResolvedValueOnce({
    rightText: "saved\n",
    hunks: [
      {
        index: 0,
        header: "@@ -1 +1 @@",
        oldStart: 1,
        oldLines: 1,
        newStart: 1,
        newLines: 1,
        lines: ["-base", "+saved"],
      },
    ],
  });
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  const cm = editor(wrapper);
  cm.dispatch({
    changes: { from: 0, to: cm.state.doc.length, insert: "saved\n" },
    selection: { anchor: 2, head: 4 },
  });
  await store.save(store.activeId);
  await flushPromises();
  expect(editor(wrapper)).toBe(cm);
  expect(cm.state.selection.main.anchor).toBe(2);
  expect(cm.state.selection.main.head).toBe(4);
  expect(wrapper.find(".cm-file-modified").exists()).toBe(true);
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe("base\n");
  expect(store.tabs[0]!.dirty).toBe(true);
});

it("keeps later edits after a write failure and retries with the latest draft", async () => {
  const write = deferred();
  mocks.diffFile.mockResolvedValue(result("base\n"));
  mocks.fileWriteWorktree.mockReturnValueOnce(write.promise);
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  const cm = editor(wrapper);
  cm.dispatch({ changes: { from: 0, insert: "initial " } });
  const saving = store.save(store.activeId);
  cm.dispatch({ changes: { from: 0, insert: "later " } });
  write.reject(new Error("write failed"));
  expect(await saving).toBe(false);
  expect(store.tabs[0]!.text).toBe("later initial base\n");
  expect(store.tabs[0]!.baseline).toBe("base\n");
  expect(store.tabs[0]!.dirty).toBe(true);
  expect(await store.save(store.activeId)).toBe(true);
  expect(mocks.fileWriteWorktree.mock.calls[1]![0].content).toBe("later initial base\n");
});

async function clickEditorMenu(wrapper: ReturnType<typeof mount>, action: string) {
  await wrapper.get("[data-file-viewer-host]").trigger("contextmenu", { clientX: 20, clientY: 30 });
  await flushPromises();
  const item = Array.from(document.querySelectorAll('[role="menuitem"]')).find((item) =>
    item.textContent?.includes(`editor.${action}`),
  ) as HTMLButtonElement;
  expect(item.disabled).toBe(false);
  item.click();
  await flushPromises();
}

it("does not apply a pending paste to a different file or the disposed editor", async () => {
  const clipboard = deferred();
  vi.mocked(navigator.clipboard.readText).mockReturnValueOnce(clipboard.promise);
  mocks.diffFile.mockResolvedValueOnce(result("first")).mockResolvedValueOnce(result("second"));
  const store = useFileViewerStore();
  await store.open("a.txt");
  const first = store.tabs[0]!;
  const wrapper = mount(FileViewer, { props: { tabId: first.id }, attachTo: document.body });
  await flushPromises();
  const original = editor(wrapper);
  await clickEditorMenu(wrapper, "paste");
  await store.open("b.txt");
  await wrapper.setProps({ tabId: store.activeId! });
  const oldDispatch = vi.spyOn(original, "dispatch");
  clipboard.resolve("clipboard text");
  await flushPromises();
  expect(oldDispatch).not.toHaveBeenCalled();
  expect(first.text).toBe("first");
  expect(store.tabs[1]!.text).toBe("second");
  expect(editor(wrapper).state.doc.toString()).toBe("second");
});

it("does not cut stale positions after the draft changed while copying", async () => {
  const clipboard = deferred();
  vi.mocked(navigator.clipboard.writeText).mockReturnValueOnce(clipboard.promise);
  mocks.diffFile.mockResolvedValueOnce(result("hello world"));
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! }, attachTo: document.body });
  await flushPromises();
  const cm = editor(wrapper);
  cm.dispatch({ selection: { anchor: 0, head: 5 } });
  await clickEditorMenu(wrapper, "cut");
  cm.contentDOM.blur();
  cm.dispatch({ changes: { from: 0, insert: "new " } });
  clipboard.resolve(undefined);
  await flushPromises();
  expect(store.tabs[0]!.text).toBe("new hello world");
});

it("abandons pending paste after the user moves the selection", async () => {
  const clipboard = deferred();
  vi.mocked(navigator.clipboard.readText).mockReturnValueOnce(clipboard.promise);
  mocks.diffFile.mockResolvedValueOnce(result("hello world"));
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! }, attachTo: document.body });
  await flushPromises();
  const cm = editor(wrapper);
  await clickEditorMenu(wrapper, "paste");
  cm.contentDOM.blur();
  cm.dispatch({ selection: { anchor: 6, head: 11 } });
  clipboard.resolve("new");
  await flushPromises();
  expect(store.tabs[0]!.text).toBe("hello world");
  expect(cm.state.selection.main.from).toBe(6);
  expect(cm.state.selection.main.to).toBe(11);
});

it.each(["cut", "paste"])(
  "still applies a current %s operation as an undoable edit",
  async (action) => {
    const clipboard = deferred();
    if (action === "cut") vi.mocked(navigator.clipboard.writeText).mockReturnValueOnce(clipboard.promise);
    else vi.mocked(navigator.clipboard.readText).mockReturnValueOnce(clipboard.promise);
    mocks.diffFile.mockResolvedValueOnce(result("hello world"));
    const store = useFileViewerStore();
    await store.open("a.txt");
    const wrapper = mount(FileViewer, {
      props: { tabId: store.activeId! },
      attachTo: document.body,
    });
    await flushPromises();
    const cm = editor(wrapper);
    cm.dispatch({ selection: { anchor: 0, head: 5 } });
    await clickEditorMenu(wrapper, action);
    // happy-dom fires selectionchange synchronously during focused CM updates.
    cm.contentDOM.blur();
    clipboard.resolve(action === "cut" ? undefined : "pasted");
    await flushPromises();
    expect(store.tabs[0]!.text).toBe(action === "cut" ? " world" : "pasted world");
    expect(store.tabs[0]!.dirty).toBe(true);
    expect(undo(cm)).toBe(true);
    expect(store.tabs[0]!.text).toBe("hello world");
  },
);

it("abandons a pending paste after closing and reopening the same file", async () => {
  const clipboard = deferred();
  vi.mocked(navigator.clipboard.readText).mockReturnValueOnce(clipboard.promise);
  mocks.diffFile.mockResolvedValueOnce(result("first")).mockResolvedValueOnce(result("reopened"));
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! }, attachTo: document.body });
  await flushPromises();
  const original = editor(wrapper);
  await clickEditorMenu(wrapper, "paste");
  store.closeTab(store.activeId!);
  await flushPromises();
  await store.open("a.txt");
  await flushPromises();
  const oldDispatch = vi.spyOn(original, "dispatch");
  clipboard.resolve("clipboard text");
  await flushPromises();
  expect(oldDispatch).not.toHaveBeenCalled();
  expect(store.tabs[0]!.text).toBe("reopened");
  expect(store.tabs[0]!.dirty).toBe(false);
});

it("seeds the find bar from the selected word, navigates matches, and supports undoable replace-all", async () => {
  mocks.diffFile.mockResolvedValueOnce(
    result("const alpha = 1;\nconst beta = alpha + alpha;\n// done\n"),
  );
  const store = useFileViewerStore();
  await store.open("sample.ts");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! }, attachTo: document.body });
  await flushPromises();
  const cm = editor(wrapper);

  // Lightweight syntax highlight marks should be rendered for .ts files.
  expect(wrapper.find(".cm-tok-keyword").exists()).toBe(true);
  expect(wrapper.find(".cm-tok-comment").exists()).toBe(true);

  // Select "alpha" and press Ctrl+F
  cm.dispatch({ selection: { anchor: 6, head: 11 } });
  await wrapper.trigger("keydown", { key: "f", ctrlKey: true });
  await flushPromises();

  const findInput = wrapper.get<HTMLInputElement>("[data-editor-find-input]");
  expect(findInput.element.value).toBe("alpha");
  expect(wrapper.get("[data-editor-find-count]").text()).toBe("1 / 3");

  await wrapper.get("[data-editor-find-next]").trigger("click");
  expect(wrapper.get("[data-editor-find-count]").text()).toBe("2 / 3");

  // Open replace via Ctrl+H and replace all
  await wrapper.trigger("keydown", { key: "h", ctrlKey: true });
  await flushPromises();
  await wrapper.get("[data-editor-replace-input]").setValue("gamma");
  await wrapper.get("[data-editor-replace-all]").trigger("click");
  await flushPromises();

  expect(store.tabs[0]!.text).toBe("const gamma = 1;\nconst beta = gamma + gamma;\n// done\n");
  expect(store.tabs[0]!.dirty).toBe(true);

  // Single undo restores all replaced occurrences
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe("const alpha = 1;\nconst beta = alpha + alpha;\n// done\n");
});

it("highlights active multi-line paragraph and reveals target line via openAt", async () => {
  mocks.diffFile.mockResolvedValueOnce(result("intro\n\npara one\npara two\n\ntail\n"));
  const store = useFileViewerStore();
  await store.openAt("notes.md", 3, 5, 3);
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! }, attachTo: document.body });
  await flushPromises();
  const cm = editor(wrapper);
  expect(cm.state.sliceDoc(cm.state.selection.main.from, cm.state.selection.main.to)).toBe("one");
  expect(wrapper.findAll(".cm-active-paragraph").length).toBeGreaterThanOrEqual(2);
});
