import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick, reactive } from "vue";
import { EditorView } from "@codemirror/view";
import { EditorSelection, EditorState } from "@codemirror/state";
import { redo, undo } from "@codemirror/commands";
import { SearchQuery, openSearchPanel, replaceAll, setSearchQuery } from "@codemirror/search";
import FileViewer from "./FileViewer.vue";
import { useFileViewerStore } from "@/stores/fileViewerStore";
import { beginWorktreeRestore } from "@/stores/worktreeRestoreEditors";

const mocks = vi.hoisted(() => ({
  blameFile: vi.fn(),
  diffFile: vi.fn(),
  fileWriteWorktree: vi.fn(),
  revertHunks: vi.fn(),
  fsReadFile: vi.fn(),
  fsWriteFile: vi.fn(),
  workspace: {} as any,
  layout: {} as any,
  changes: { refresh: vi.fn() },
  toast: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => mocks.layout }));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => mocks.changes }));
vi.mock("@/stores/conflictsStore", () => ({
  useConflictsStore: () => ({ busy: false, mergeTabs: [] }),
}));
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
  mocks.fsWriteFile.mockResolvedValue(null);
  mocks.fsReadFile.mockResolvedValue("base\n");
  mocks.diffFile.mockResolvedValue({ rightText: "base\n", hunks: [] });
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

async function rollbackFixture() {
  const text = "same\r\nchanged\r\nend";
  const hunks = [{ index: 0, header: "@@ -1,3 +1,3 @@", oldStart: 1, oldLines: 3,
    newStart: 1, newLines: 3, lines: [" same", "-original", "+changed", " end"] }];
  mocks.fsReadFile.mockResolvedValue(text);
  mocks.diffFile.mockResolvedValue({ rightText: text, hunks });
  const store = useFileViewerStore();
  await store.open("a.txt");
  const tab = store.tabs[0]!;
  const wrapper = mount(FileViewer, { props: { tabId: tab.id }, attachTo: document.body });
  await flushPromises();
  return { store, tab, wrapper, text, hunks, button: () => wrapper.get<HTMLButtonElement>('[data-hunk-action="revert"]') };
}

it("rolls back from the file gutter, keeps the editor and selection, and supports undo with exact CRLF", async () => {
  const { tab, wrapper, text, hunks, button } = await rollbackFixture();
  const cm = editor(wrapper);
  cm.dispatch({ selection: { anchor: 2, head: 3 } });
  cm.scrollDOM.scrollTop = 10;
  const top = cm.scrollDOM.scrollTop;
  mocks.fsReadFile.mockResolvedValue("same\r\noriginal\r\nend");
  mocks.diffFile.mockResolvedValue({ rightText: "same\r\noriginal\r\nend", hunks: [] });
  await button().trigger("click");
  await flushPromises();
  expect(mocks.revertHunks).toHaveBeenCalledExactlyOnceWith({ repoId: "repo-A", path: "repo-A",
    filePath: "a.txt", hunkIndexes: [0], expectedHunks: hunks, revertToHead: true });
  expect(editor(wrapper)).toBe(cm);
  expect(tab.text).toBe("same\r\noriginal\r\nend");
  expect(tab.dirty).toBe(false);
  expect(cm.state.selection.main).toMatchObject({ anchor: 2, head: 3 });
  expect(cm.scrollDOM.scrollTop).toBe(top);
  expect(undo(cm)).toBe(true);
  expect(tab.text).toBe(text);
  expect(tab.dirty).toBe(true);
});

it("disables rollback for unsaved drafts and enables it again after undo", async () => {
  const { wrapper, button } = await rollbackFixture();
  editor(wrapper).dispatch({ changes: { from: 0, insert: "draft" } });
  await flushPromises();
  expect(button().element.disabled).toBe(true);
  expect(button().attributes("title")).toContain("diff.saveBeforeRollback");
  button().element.click();
  expect(mocks.revertHunks).not.toHaveBeenCalled();
  undo(editor(wrapper));
  await flushPromises();
  expect(button().element.disabled).toBe(false);
});

it("protects an in-flight rollback from repeated clicks and editor input", async () => {
  const { tab, wrapper, text, button } = await rollbackFixture();
  const pending = deferred();
  mocks.revertHunks.mockReturnValue(pending.promise);
  await button().trigger("click");
  await flushPromises();
  expect(tab.restorePending).toBe(true);
  expect(editor(wrapper).state.readOnly).toBe(true);
  button().element.click();
  expect(mocks.revertHunks).toHaveBeenCalledOnce();
  pending.reject(new Error("changed since preview"));
  await flushPromises();
  expect(tab.text).toBe(text);
  expect(tab.restorePending).toBe(false);
  expect(editor(wrapper).state.readOnly).toBe(false);
  expect(wrapper.text()).toContain("changed since preview");
  expect(button().element.disabled).toBe(true);
  const review = wrapper.findAll("button").find(b => b.text() === "diff.refreshHunks")!;
  await review.trigger("click");
  await flushPromises();
  expect(mocks.revertHunks).toHaveBeenCalledOnce();
  expect(button().element.disabled).toBe(false);
});

it("reports a successful write with failed read separately and prevents saving the previous buffer", async () => {
  const { tab, store, wrapper, button } = await rollbackFixture();
  mocks.fsReadFile.mockRejectedValueOnce(new Error("read failed"));
  await button().trigger("click");
  await flushPromises();
  expect(wrapper.text()).toContain("diff.hunkRefreshFailed");
  expect(tab.editable).toBe(false);
  expect(await store.save(tab.id)).toBe(false);
  expect(mocks.fileWriteWorktree).not.toHaveBeenCalled();
});

it("does not replace another file opened while the original rollback finishes", async () => {
  const { store, tab, wrapper, button } = await rollbackFixture();
  const pending = deferred();
  mocks.revertHunks.mockReturnValue(pending.promise);
  await button().trigger("click");
  store.closeTab(tab.id);
  pending.resolve(null);
  await flushPromises();
  expect(store.tabs).toHaveLength(0);
  expect(store.fileMutationPending).toBe(false);
  expect(wrapper.text()).toBe("");
});

it("temporarily protects a restored file without losing selection or undo after failure", async () => {
  const store = useFileViewerStore();
  await store.open("a.txt");
  const tab = store.tabs[0]!;
  const wrapper = mount(FileViewer, { props: { tabId: tab.id } });
  await flushPromises();
  const cm = editor(wrapper);
  cm.dispatch({ changes: { from: 0, to: 4, insert: "saved" }, selection: { anchor: 3 } });
  await store.save(tab.id);
  const selection = cm.state.selection;
  const lock = beginWorktreeRestore("repo-A", ["a.txt"]);
  await flushPromises();
  expect(editor(wrapper)).toBe(cm);
  expect(cm.state.facet(EditorState.readOnly)).toBe(true);
  expect(wrapper.get('[role="status"]').text()).toContain("history.restoring");
  expect(wrapper.attributes("aria-busy")).toBe("true");
  expect(cm.contentDOM.getAttribute("contenteditable")).toBe("false");
  expect(undo(cm)).toBe(false);
  expect(cm.state.doc.toString()).toBe("saved\n");
  lock.release();
  await flushPromises();
  expect(editor(wrapper)).toBe(cm);
  expect(cm.state.selection.eq(selection)).toBe(true);
  expect(cm.state.facet(EditorState.readOnly)).toBe(false);
  expect(undo(cm)).toBe(true);
  expect(tab.text).toBe("base\n");
  expect(tab.dirty).toBe(true);
});
it("reveals a search result after loading and keeps a cached draft and undo history", async () => {
  mocks.fsReadFile.mockResolvedValue("first\n😀 match\nlast");
  const store = useFileViewerStore();
  const pending = store.open("a.txt", { folderPath: "C:/plain", line: 2, column: 4 });
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await pending;
  await flushPromises();
  const view = editor(wrapper);
  expect(view.state.selection.main.head).toBe(9);
  view.dispatch({ changes: { from: view.state.doc.length, insert: " draft" } });
  await store.open("a.txt", { folderPath: "C:/plain", line: 999, column: 999 });
  await flushPromises();
  expect(editor(wrapper)).toBe(view);
  expect(view.state.selection.main.head).toBe(view.state.doc.length);
  expect(view.state.doc.toString()).toContain(" draft");
  undo(view);
  expect(view.state.doc.toString()).not.toContain(" draft");
});

it("renders the first asynchronous file result after the loading host is replaced", async () => {
  const response = deferred();
  mocks.fsReadFile.mockReturnValue(response.promise);
  const store = useFileViewerStore();
  const pending = store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  expect(wrapper.get('[role="status"]').text()).toBe("editor.loading");
  expect(wrapper.find(".cm-editor").exists()).toBe(false);
  response.resolve("base\nworking\n");
  await pending;
  await flushPromises();
  expect(wrapper.find('[role="status"]').exists()).toBe(false);
  expect(editor(wrapper).state.doc.toString()).toBe("base\nworking\n");
  expect(wrapper.findAll(".cm-editor")).toHaveLength(1);
});

it.each([false, true])("renders and preserves the editor while initial Git marks arrive (edited: %s)", async (edited) => {
  const marks = deferred();
  mocks.diffFile.mockReturnValueOnce(marks.promise);
  const store = useFileViewerStore();
  const opening = store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  expect(wrapper.find('[role="status"]').exists()).toBe(false);
  const cm = editor(wrapper);
  if (edited) cm.dispatch({ changes: { from: 0, insert: "draft " } });
  cm.dispatch({ selection: { anchor: 1, head: 3 } });
  marks.resolve({ rightText: "base\n", hunks: [{ index: 0, header: "@@ -1 +1 @@",
    oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-before", "+base"] }] });
  await opening;
  await flushPromises();
  expect(editor(wrapper)).toBe(cm);
  expect(cm.state.selection.main.anchor).toBe(1);
  expect(cm.state.selection.main.head).toBe(3);
  expect(cm.state.doc.toString()).toBe(edited ? "draft base\n" : "base\n");
  if (edited) {
    expect(store.tabs[0]!.hunks).toEqual([]);
    expect(undo(cm)).toBe(true);
    expect(store.tabs[0]!.text).toBe("base\n");
  } else expect(wrapper.find(".cm-file-modified").exists()).toBe(true);
});

it("preserves the editor instance and undo on rename and can reopen the old path", async () => {
  mocks.fsReadFile.mockResolvedValue("original");
  const store = useFileViewerStore();
  await store.open("a.txt", { folderPath: "C:/plain" });
  const id = store.activeId!;
  const wrapper = mount(FileViewer, { props: { tabId: id } });
  await flushPromises();
  const view = editor(wrapper);
  view.dispatch({ changes: { from: 0, to: 8, insert: "draft" } });
  store.applyFileMutation("C:/plain", "rename", [{ path: "a.txt", destination: "b.txt" }]);
  await flushPromises();
  expect(editor(wrapper)).toBe(view);
  expect(store.activeId).toBe(id);
  expect(store.tabs[0]?.path).toBe("b.txt");
  undo(view);
  expect(view.state.doc.toString()).toBe("original");
  await store.open("a.txt", { folderPath: "C:/plain" });
  expect(new Set(store.tabs.map((tab) => tab.id)).size).toBe(2);
});

it.each([
  ["script.ts", "script.py", "const value = 1;\n# note\n", "const", "# note"],
  ["notes.txt", "src/main.rs", "pub fn main() {}", "", "pub"],
  ["script.py", "notes.txt", "# note\nvalue = 1", "# note", ""],
] as const)("refreshes syntax when %s becomes %s without replacing the document", async (path, destination, text, before, after) => {
  mocks.fsReadFile.mockResolvedValue(text);
  const store = useFileViewerStore();
  await store.open(path, { folderPath: "C:/plain" });
  const tab = store.tabs[0]!;
  const wrapper = mount(FileViewer, { props: { tabId: tab.id } });
  await flushPromises();
  const view = editor(wrapper);
  const tokens = () => wrapper.findAll('.cm-tok-keyword, .cm-tok-comment').map((item) => item.text());
  if (before) expect(tokens()).toContain(before);
  else expect(tokens()).toEqual([]);
  view.dispatch({ changes: { from: view.state.doc.length, insert: " draft" }, selection: { anchor: 1 } });
  const document = view.state.doc, selection = view.state.selection;
  store.applyFileMutation("C:/plain", "rename", [{ path, destination }]);
  await flushPromises();
  expect(editor(wrapper)).toBe(view);
  expect(view.state.doc).toBe(document);
  expect(view.state.selection.eq(selection)).toBe(true);
  expect(tab.dirty).toBe(true);
  if (after) expect(tokens()).toContain(after);
  else expect(tokens()).toEqual([]);
  if (before && before !== after) expect(tokens()).not.toContain(before);
  expect(undo(view)).toBe(true);
  expect(view.state.doc.toString()).toBe(text);
  expect(redo(view)).toBe(true);
  expect(view.state.doc.toString()).toBe(text + " draft");
  await store.save(tab.id);
  expect(mocks.fsWriteFile).toHaveBeenLastCalledWith(expect.objectContaining({filePath: destination, content: text + " draft"}));
});

it("keeps same-language directory moves stable and uses renamed syntax after remount", async () => {
  mocks.fsReadFile.mockResolvedValue("# note\nconst value = 1");
  const store = useFileViewerStore();
  await store.open("src/script.ts", { folderPath: "C:/plain" });
  const tab = store.tabs[0]!;
  let wrapper = mount(FileViewer, { props: { tabId: tab.id } });
  await flushPromises();
  const view = editor(wrapper);
  const state = view.state;
  store.applyFileMutation("C:/plain", "move", [{ path: "src", destination: "lib" }]);
  await flushPromises();
  expect(tab.path).toBe("lib/script.ts");
  expect(editor(wrapper)).toBe(view);
  expect(view.state.doc).toBe(state.doc);
  expect(view.state.selection.eq(state.selection)).toBe(true);
  store.applyFileMutation("C:/plain", "rename", [{ path: "lib/script.ts", destination: "lib/script.py" }]);
  await flushPromises();
  wrapper.unmount();
  wrapper = mount(FileViewer, { props: { tabId: tab.id } });
  await flushPromises();
  expect(wrapper.find('.cm-tok-comment').text()).toBe("# note");
  expect(wrapper.findAll('.cm-tok-keyword').map((item) => item.text())).not.toContain("const");
});

it("shows in-file search count and current index after query and navigation", async () => {
  mocks.fsReadFile.mockResolvedValue("hit HIT hits\n");
  const store = useFileViewerStore();
  await store.open("a.txt", { folderPath: "C:/plain" });
  const wrapper = mount(FileViewer, { props: { tabId: store.tabs[0]!.id } });
  await flushPromises();
  const view = editor(wrapper);
  view.dispatch({
    effects: setSearchQuery.of(new SearchQuery({ search: "hit", caseSensitive: true })),
    selection: { anchor: 0, head: 3 },
  });
  expect(openSearchPanel(view)).toBe(true);
  await flushPromises();
  expect(wrapper.get(".cm-search-count").text()).toBe("1 / 2");
  wrapper.get('button[name="next"]').element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await flushPromises();
  expect(wrapper.get(".cm-search-count").text()).toBe("2 / 2");
  const input = wrapper.get('input[name="search"]').element as HTMLInputElement;
  input.value = "zzz";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await flushPromises();
  expect(wrapper.get(".cm-search-count").text()).toBe("editor.searchNoResults");
});

it("restores Vue script colors after a closed JSDoc block", async () => {
  mocks.fsReadFile.mockResolvedValue("/**\n * 加载场景内数据\n */\nconst loadMain = 1;\n");
  const store = useFileViewerStore();
  await store.open("src/Scene.vue", { folderPath: "C:/plain" });
  const wrapper = mount(FileViewer, { props: { tabId: store.tabs[0]!.id } });
  await flushPromises();
  expect(wrapper.findAll(".cm-tok-comment").map((item) => item.text())).toEqual([
    "/**",
    "* 加载场景内数据",
    "*/",
  ]);
  expect(wrapper.findAll(".cm-tok-keyword").map((item) => item.text())).toContain("const");
  expect(wrapper.text()).toContain("loadMain");
});

it("displays an asynchronous load failure instead of a blank document", async () => {
  const response = deferred();
  mocks.fsReadFile.mockReturnValue(response.promise);
  const store = useFileViewerStore();
  const pending = store.open("missing.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  response.reject(new Error("missing file"));
  await pending;
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toContain("missing file");
  expect(wrapper.find('.cm-editor').exists()).toBe(false);
});

it("retries from the error panel with busy feedback and keeps the recovered editor editable", async () => {
  mocks.fsReadFile.mockRejectedValueOnce(new Error("access denied"));
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, {
    props: { tabId: store.activeId! },
    attachTo: document.body,
  });
  await flushPromises();
  const retry = wrapper.get("button");
  expect(retry.text()).toBe("editor.retryLoad");
  const read = deferred();
  mocks.fsReadFile.mockReturnValueOnce(read.promise);
  retry.element.focus();
  await retry.trigger("click");
  await retry.trigger("click");
  expect(wrapper.attributes("aria-busy")).toBe("true");
  expect(wrapper.get('[role="status"]').text()).toBe("editor.loading");
  expect(wrapper.get('[role="alert"]').text()).toContain("access denied");
  expect(retry.attributes("disabled")).toBeDefined();
  expect(mocks.fsReadFile).toHaveBeenCalledTimes(2);
  read.resolve("recovered");
  await flushPromises();
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  expect(wrapper.attributes("aria-busy")).toBeUndefined();
  const cm = editor(wrapper);
  expect(cm.state.doc.toString()).toBe("recovered");
  expect(cm.contentDOM.getAttribute("contenteditable")).toBe("true");
  cm.dispatch({ changes: { from: cm.state.doc.length, insert: " draft" } });
  expect(await store.saveActive()).toBe(true);
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe("recovered");
});

it.each([false, true])(
  "keeps retry errors and protects outside focus with search reveal %s",
  async (reveal) => {
    mocks.fsReadFile
      .mockRejectedValueOnce(new Error("first error"))
      .mockRejectedValueOnce(new Error("second error"));
    const store = useFileViewerStore();
    await store.open(
      "a.txt",
      reveal ? { folderPath: "repo-A", line: 2, column: 3 } : undefined,
    );
    const wrapper = mount(FileViewer, {
      props: { tabId: store.activeId! },
      attachTo: document.body,
    });
    await flushPromises();
    await wrapper.get("button").trigger("click");
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain("second error");
    expect(wrapper.get("button").attributes("disabled")).toBeUndefined();
    const read = deferred();
    mocks.fsReadFile.mockReturnValueOnce(read.promise);
    wrapper.get("button").element.focus();
    await wrapper.get("button").trigger("click");
    const outside = document.createElement("input");
    document.body.append(outside);
    outside.focus();
    try {
      read.resolve("first\nsecond\n");
      await flushPromises();
      expect(document.activeElement).toBe(outside);
      if (reveal) expect(editor(wrapper).state.selection.main.head).toBe(8);
    } finally {
      outside.remove();
    }
  },
);

it("keeps the original search reveal through a failed read and successful retry", async () => {
  mocks.fsReadFile.mockRejectedValueOnce(new Error("temporarily unavailable"));
  const store = useFileViewerStore();
  await store.open("a.txt", { folderPath: "repo-A", line: 2, column: 3 });
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  expect(store.tabs[0]!.reveal).toEqual({ line: 2, column: 3 });
  mocks.fsReadFile.mockResolvedValueOnce("first\nsecond\n");
  await wrapper.get("button").trigger("click");
  await flushPromises();
  expect(editor(wrapper).state.selection.main.head).toBe(8);
});

it("reports a rejected binary Commit file without exposing editable error text", async () => {
  mocks.fsReadFile.mockRejectedValueOnce(new Error("binary files cannot be edited as text"));
  mocks.diffFile.mockResolvedValue({ rightText: null, hunks: [], binary: true });
  const store = useFileViewerStore();
  await store.open("binary.dat");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  expect(wrapper.find('.cm-editor').exists()).toBe(false);
  expect(wrapper.get('[role="alert"]').text()).toContain("binary files cannot be edited as text");
  store.setDocument(store.activeId!, "overwrite");
  expect(store.tabs[0]!.text).toBe("");
  expect(await store.saveActive()).toBe(false);
  expect(mocks.fileWriteWorktree).not.toHaveBeenCalled();
});

it("renders cached empty files and releases each editor when switching through a loading file", async () => {
  mocks.fsReadFile.mockResolvedValueOnce("");
  const store = useFileViewerStore();
  await store.open("empty.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await nextTick();
  const first = editor(wrapper);
  expect(first.state.doc.length).toBe(0);
  const firstDestroy = vi.spyOn(first, "destroy");

  const response = deferred();
  mocks.fsReadFile.mockReturnValueOnce(response.promise);
  const pending = store.open("later.txt");
  await wrapper.setProps({ tabId: store.activeId! });
  expect(wrapper.get('[role="status"]').text()).toBe("editor.loading");
  expect(firstDestroy).toHaveBeenCalledOnce();
  response.resolve("later");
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
  mocks.fsReadFile.mockReturnValueOnce(old.promise);
  const store = useFileViewerStore();
  const pending = store.open("a.txt");
  mocks.workspace.repoPath = "repo-B";
  expect(store.tabs).toEqual([]);
  expect(store.activeId).toBeNull();
  mocks.workspace.repoPath = "repo-A";
  mocks.fsReadFile.mockResolvedValueOnce("current");
  await store.open("a.txt");
  old.resolve("obsolete");
  await pending;
  expect(store.tabs).toHaveLength(1);
  expect(store.tabs[0]!.text).toBe("current");
});

it("does not overwrite a reopened file with the closed tab's late response", async () => {
  const old = deferred();
  mocks.fsReadFile.mockReturnValueOnce(old.promise);
  const store = useFileViewerStore();
  const pending = store.open("a.txt");
  store.closeTab(store.activeId!);
  mocks.fsReadFile.mockResolvedValueOnce("reopened");
  await store.open("a.txt");
  old.resolve("closed");
  await pending;
  expect(store.tabs).toHaveLength(1);
  expect(store.tabs[0]!.text).toBe("reopened");
});

it("marks the tab dirty after edits and clears dirty when restored to baseline", async () => {
  mocks.fsReadFile.mockResolvedValueOnce("base\n");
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

it.each([
  ["BOM and CRLF", "\ufefffirst\r\nsecond\r\n"],
  ["mixed line endings", "\ufefffirst\r\nsecond\nthird\rfourth\r\n"],
])("restores the exact saved %s bytes after undo", async (_label, baseline) => {
  mocks.fsReadFile.mockResolvedValueOnce(baseline);
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  const cm = editor(wrapper);
  cm.dispatch({ changes: { from: 1, to: 6, insert: "changed" } });
  expect(store.tabs[0]!.dirty).toBe(true);
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe(baseline);
  expect(store.tabs[0]!.dirty).toBe(false);
  expect(await store.saveActive()).toBe(true);
  expect(mocks.fileWriteWorktree).not.toHaveBeenCalled();
  expect(redo(cm)).toBe(true);
  expect(store.tabs[0]!.dirty).toBe(true);
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe(baseline);
  expect(store.tabs[0]!.dirty).toBe(false);
});

it("compares undo against the latest successful save instead of the initial baseline", async () => {
  const baseline = "\ufefffirst\r\nsecond\nthird\r";
  mocks.fsReadFile.mockResolvedValueOnce(baseline);
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  const cm = editor(wrapper);
  cm.dispatch({ changes: { from: 1, to: 6, insert: "saved" }, userEvent: "input.paste" });
  const saved = store.tabs[0]!.text;
  expect(await store.saveActive()).toBe(true);
  cm.dispatch({
    changes: { from: cm.state.doc.length, insert: "later" },
    userEvent: "input.paste",
  });
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe(saved);
  expect(store.tabs[0]!.dirty).toBe(false);
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]!.dirty).toBe(true);
  expect(store.tabs[0]!.baseline).toBe(saved);
});

it.each([
  ["CRLF", "first\r\nsecond\r\n"],
  ["BOM and mixed endings", "\ufefffirst\r\nsecond\nthird\rfourth"],
  ["CR", "first\rsecond\r"],
  ["LF", "first\nsecond\n"],
])("preserves untouched %s bytes when editing and saving one word", async (_label, baseline) => {
  mocks.fsReadFile.mockResolvedValueOnce(baseline);
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  const cm = editor(wrapper);
  const from = cm.state.doc.toString().indexOf("second");
  cm.dispatch({ changes: { from, to: from + 6, insert: "changed" } });
  const expected = baseline.replace("second", "changed");
  expect(store.tabs[0]!.text).toBe(expected);
  expect(await store.saveActive()).toBe(true);
  expect(mocks.fileWriteWorktree.mock.calls[0]![0].content).toBe(expected);
  expect(store.tabs[0]!.dirty).toBe(false);
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe(baseline);
  expect(store.tabs[0]!.dirty).toBe(true);
  expect(redo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe(expected);
  expect(store.tabs[0]!.dirty).toBe(false);
});

it("uses the existing newline style for inserted lines in a non-Git file", async () => {
  const baseline = "\ufeffone\r\ntwo\nthree\rfour";
  mocks.workspace.isRepo = false;
  mocks.fsReadFile.mockResolvedValueOnce(baseline);
  const store = useFileViewerStore();
  await store.open("note.txt", { folderPath: "C:/plain" });
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  const cm = editor(wrapper);
  cm.dispatch({ changes: { from: 4, insert: "\nnew" } });
  const expected = "\ufeffone\r\nnew\r\ntwo\nthree\rfour";
  expect(store.tabs[0]!.text).toBe(expected);
  expect(await store.saveActive()).toBe(true);
  expect(mocks.fsWriteFile.mock.calls[0]![0].content).toBe(expected);
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe(baseline);
  expect(redo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe(expected);
});

it("restores mixed endings across a multi-line deletion after saving and remounting", async () => {
  const baseline = "one\r\ntwo\nthree\rfour";
  mocks.fsReadFile.mockResolvedValueOnce(baseline);
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  const cm = editor(wrapper);
  cm.dispatch({ changes: { from: 2, to: 10, insert: "X\nY" } });
  const expected = "onX\r\nYree\rfour";
  expect(store.tabs[0]!.text).toBe(expected);
  expect(await store.saveActive()).toBe(true);
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe(baseline);
  expect(redo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe(expected);
  wrapper.unmount();
  const remounted = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  const reopened = editor(remounted);
  reopened.dispatch({ changes: { from: 0, insert: "edited " } });
  expect(await store.saveActive()).toBe(true);
  expect(mocks.fileWriteWorktree.mock.calls[1]![0].content).toBe("edited " + expected);
});

it("keeps each original separator through Replace All, save and undo", async () => {
  const baseline = "\ufeffmatch\r\nmatch\nmatch\rlast";
  mocks.fsReadFile.mockResolvedValueOnce(baseline);
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  const cm = editor(wrapper);
  cm.dispatch({
    effects: setSearchQuery.of(new SearchQuery({ search: "match", replace: "done" })),
  });
  expect(replaceAll(cm)).toBe(true);
  const expected = "\ufeffdone\r\ndone\ndone\rlast";
  expect(store.tabs[0]!.text).toBe(expected);
  expect(await store.saveActive()).toBe(true);
  expect(mocks.fileWriteWorktree.mock.calls[0]![0].content).toBe(expected);
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe(baseline);
  expect(redo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe(expected);
  expect(store.tabs[0]!.dirty).toBe(false);
});

it.each(["middle", "end"])(
  "preserves line endings and caret position when pasting CRLF text at the %s",
  async (position) => {
    const baseline = "\ufeffone\r\nlast tail";
    mocks.fsReadFile.mockResolvedValueOnce(baseline);
    const clipboard = deferred();
    vi.mocked(navigator.clipboard.readText).mockReturnValueOnce(clipboard.promise);
    const store = useFileViewerStore();
    await store.open("a.txt");
    const wrapper = mount(FileViewer, {
      props: { tabId: store.activeId! },
      attachTo: document.body,
    });
    await flushPromises();
    const cm = editor(wrapper);
    const from = position === "middle" ? 1 : cm.state.doc.length;
    cm.dispatch({ selection: { anchor: from } });
    await clickEditorMenu(wrapper, "paste");
    // Avoid happy-dom's synchronous selectionchange during a focused CM update.
    cm.contentDOM.blur();
    clipboard.resolve("A\r\nB");
    await flushPromises();
    const expected = position === "middle" ? "\ufeffA\r\nBone\r\nlast tail" : baseline + "A\r\nB";
    expect(store.tabs[0]!.text).toBe(expected);
    expect(cm.state.selection.main.head).toBe(from + 3);
    expect(await store.saveActive()).toBe(true);
    expect(mocks.fileWriteWorktree.mock.calls[0]![0].content).toBe(expected);
    expect(undo(cm)).toBe(true);
    expect(store.tabs[0]!.text).toBe(baseline);
  },
);

it("keeps newline metadata with edits made during a pending save", async () => {
  const baseline = "one\r\ntwo\nthree\r";
  mocks.fsReadFile.mockResolvedValueOnce(baseline);
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  const cm = editor(wrapper);
  cm.dispatch({ changes: { from: 0, insert: "saved " }, userEvent: "input.paste" });
  const write = deferred();
  mocks.fileWriteWorktree.mockReturnValueOnce(write.promise);
  const saving = store.saveActive();
  cm.dispatch({
    changes: { from: cm.state.doc.length, insert: "later\n" },
    userEvent: "input.paste",
  });
  write.resolve(null);
  expect(await saving).toBe(true);
  expect(store.tabs[0]!.baseline).toBe("saved " + baseline);
  expect(store.tabs[0]!.text).toBe("saved " + baseline + "later\r\n");
  expect(store.tabs[0]!.dirty).toBe(true);
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe("saved " + baseline);
  expect(store.tabs[0]!.dirty).toBe(false);
  expect(redo(cm)).toBe(true);
  expect(await store.saveActive()).toBe(true);
  expect(mocks.fileWriteWorktree.mock.calls[1]![0].content).toBe("saved " + baseline + "later\r\n");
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
  mocks.fsReadFile.mockResolvedValueOnce("hello\n");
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

it("allows a second save and keeps selection and undo while Git line marks are pending", async () => {
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  const cm = editor(wrapper);
  const read = deferred();
  mocks.diffFile.mockReturnValueOnce(read.promise);
  cm.dispatch({ changes: { from: 0, insert: "first " }, userEvent: "input.paste" });
  const first = store.saveActive();
  await flushPromises();
  expect(wrapper.text()).not.toContain("editor.saving");
  cm.dispatch({
    changes: { from: 0, insert: "second " },
    selection: { anchor: 2, head: 4 },
    userEvent: "input.paste",
  });
  mocks.diffFile.mockResolvedValueOnce(result("second first base\n"));
  const second = store.saveActive();
  await flushPromises();
  expect(mocks.fileWriteWorktree.mock.calls[1]![0].content).toBe("second first base\n");
  read.resolve(result("first base\n"));
  expect(await Promise.all([first, second])).toEqual([true, true]);
  await flushPromises();
  expect(editor(wrapper)).toBe(cm);
  expect(cm.state.selection.main.anchor).toBe(2);
  expect(cm.state.selection.main.head).toBe(4);
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]).toMatchObject({ text: "first base\n", dirty: true });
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
  mocks.fsReadFile.mockResolvedValueOnce("first").mockResolvedValueOnce("second");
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
  mocks.fsReadFile.mockResolvedValueOnce("hello world");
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
  mocks.fsReadFile.mockResolvedValueOnce("hello world");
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
    if (action === "cut")
      vi.mocked(navigator.clipboard.writeText).mockReturnValueOnce(clipboard.promise);
    else vi.mocked(navigator.clipboard.readText).mockReturnValueOnce(clipboard.promise);
    mocks.fsReadFile.mockResolvedValueOnce("hello world");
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
  mocks.fsReadFile.mockResolvedValueOnce("first").mockResolvedValueOnce("reopened");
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

it("edits and saves a non-Git file through the same editor component", async () => {
  mocks.workspace.isRepo = false;
  mocks.workspace.folderPath = "C:/plain";
  mocks.workspace.repoPath = "C:/plain";
  mocks.fsReadFile.mockResolvedValue("plain text\n");
  const store = useFileViewerStore();
  await store.open("note.txt", { folderPath: "C:/plain" });
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! } });
  await flushPromises();
  const view = editor(wrapper);
  view.dispatch({ changes: { from: 0, insert: "edited " } });
  await store.saveActive();
  expect(mocks.fsWriteFile).toHaveBeenCalledExactlyOnceWith({
    folderPath: "C:/plain",
    filePath: "note.txt",
    content: "edited plain text\n",
  });
  expect(mocks.diffFile).not.toHaveBeenCalled();
  expect(store.tabs[0]!.dirty).toBe(false);
});

async function multiSelectionFixture(mainIndex = 0, text = "one middle two tail") {
  mocks.fsReadFile.mockResolvedValueOnce(text);
  const store = useFileViewerStore();
  await store.open("multi.txt");
  const wrapper = mount(FileViewer, { props: { tabId: store.activeId! }, attachTo: document.body });
  await flushPromises();
  const cm = editor(wrapper);
  const selection = EditorSelection.create([
    EditorSelection.range(3, 0),
    EditorSelection.cursor(5),
    EditorSelection.range(11, 14),
  ], mainIndex);
  cm.dispatch({ selection });
  // happy-dom fires selectionchange synchronously inside focus(), collapsing
  // secondary ranges. Real focus/menu/undo behavior is covered in Chromium.
  vi.spyOn(cm, "focus").mockImplementation(() => {});
  return { store, wrapper, cm, selection };
}

it.each([0, 1, 2])("multi-selection copy includes all selected fragments with main range %i", async (mainIndex) => {
  const { wrapper, cm, selection } = await multiSelectionFixture(mainIndex);
  await clickEditorMenu(wrapper, "copy");
  expect(navigator.clipboard.writeText).toHaveBeenCalledExactlyOnceWith("one\ntwo");
  expect(cm.state.selection.eq(selection)).toBe(true);
  expect(cm.state.doc.toString()).toBe("one middle two tail");
});

it.each([0, 1, 2])("multi-selection cut removes every selected range and preserves other cursors (%i)", async (mainIndex) => {
  const { store, wrapper, cm, selection } = await multiSelectionFixture(mainIndex);
  const request = deferred();
  vi.mocked(navigator.clipboard.writeText).mockReturnValueOnce(request.promise);
  await clickEditorMenu(wrapper, "cut");
  expect(navigator.clipboard.writeText).toHaveBeenCalledExactlyOnceWith("one\ntwo");
  expect(store.tabs[0]!.text).toBe("one middle two tail");
  cm.contentDOM.blur();
  request.resolve(undefined);
  await flushPromises();
  expect(store.tabs[0]!.text).toBe(" middle  tail");
  expect(cm.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([[0, 0], [2, 2], [8, 8]]);
  expect(cm.state.selection.mainIndex).toBe(mainIndex);
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe("one middle two tail");
  expect(cm.state.selection.eq(selection)).toBe(true);
  expect(redo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe(" middle  tail");
  expect(mocks.fileWriteWorktree).not.toHaveBeenCalled();
});

it.each([
  ["X", "X mXiddle X tail"],
  ["A\nB\nC", "A mBiddle C tail"],
  ["A\r\nB\r\nC", "A mBiddle C tail"],
  ["A\rB\rC", "A mBiddle C tail"],
  ["A\nB", "A\nB mA\nBiddle A\nB tail"],
  ["", " middle  tail"],
])("multi-selection paste distributes or repeats %j at all ranges", async (input, expected) => {
  const { store, wrapper, cm, selection } = await multiSelectionFixture(1);
  const request = deferred();
  vi.mocked(navigator.clipboard.readText).mockReturnValueOnce(request.promise);
  await clickEditorMenu(wrapper, "paste");
  cm.contentDOM.blur();
  request.resolve(input);
  await flushPromises();
  expect(store.tabs[0]!.text).toBe(expected);
  expect(cm.state.selection.ranges).toHaveLength(3);
  expect(cm.state.selection.mainIndex).toBe(1);
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe("one middle two tail");
  expect(cm.state.selection.eq(selection)).toBe(true);
  expect(redo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe(expected);
  expect(mocks.fileWriteWorktree).not.toHaveBeenCalled();
});

it("multi-selection paste preserves BOM and mixed endings through save and undo", async () => {
  const original = "\uFEFFone\r\nmiddle\r\ntwo\rtail\n";
  const { store, wrapper, cm } = await multiSelectionFixture(0, original);
  cm.dispatch({ selection: EditorSelection.create([
    EditorSelection.range(1, 4), EditorSelection.range(12, 15),
  ], 1) });
  const request = deferred();
  vi.mocked(navigator.clipboard.readText).mockReturnValueOnce(request.promise);
  await clickEditorMenu(wrapper, "paste");
  request.resolve("X\nY\nZ");
  await flushPromises();
  const expected = "\uFEFFX\r\nY\r\nZ\r\nmiddle\r\nX\r\nY\r\nZ\rtail\n";
  expect(store.tabs[0]!.text).toBe(expected);
  expect(await store.saveActive()).toBe(true);
  expect(mocks.fileWriteWorktree).toHaveBeenLastCalledWith(expect.objectContaining({ content: expected }));
  expect(undo(cm)).toBe(true);
  expect(store.tabs[0]!.text).toBe(original);
});

it.each(["cut", "paste"])("multi-selection %s ignores a result after only a secondary range changes", async (action) => {
  const { store, wrapper, cm } = await multiSelectionFixture(0);
  const request = deferred();
  const method = vi.mocked(action === "cut" ? navigator.clipboard.writeText : navigator.clipboard.readText);
  method.mockReturnValueOnce(request.promise);
  await clickEditorMenu(wrapper, action);
  cm.contentDOM.blur();
  cm.dispatch({ selection: EditorSelection.create([
    cm.state.selection.main,
    EditorSelection.cursor(7),
    EditorSelection.range(11, 14),
  ], 0) });
  request.resolve(action === "cut" ? undefined : "new");
  await flushPromises();
  expect(store.tabs[0]!.text).toBe("one middle two tail");
  expect(cm.state.selection.ranges[1]!.head).toBe(7);
});

it("multi-selection cut leaves every fragment intact on write failure and retries the full selection", async () => {
  const { store, wrapper, cm } = await multiSelectionFixture(2);
  vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new Error("clipboard busy"));
  await clickEditorMenu(wrapper, "cut");
  expect(store.tabs[0]!.text).toBe("one middle two tail");
  expect(wrapper.get('[role="alert"]').text()).toContain("clipboard busy");
  const retry = deferred();
  vi.mocked(navigator.clipboard.writeText).mockReturnValueOnce(retry.promise);
  await wrapper.get("[data-clipboard-retry]").trigger("click");
  cm.contentDOM.blur();
  retry.resolve(undefined);
  await flushPromises();
  expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith("one\ntwo");
  expect(store.tabs[0]!.text).toBe(" middle  tail");
});

it.each([0, 1, 2])("right-clicking selected text preserves every range before native focus (%i)", async (mainIndex) => {
  const { cm, selection } = await multiSelectionFixture(mainIndex);
  vi.spyOn(cm, "posAtCoords").mockReturnValue(12);
  const down = new MouseEvent("mousedown", { button: 2, clientX: 100, clientY: 10, bubbles: true, cancelable: true });
  cm.contentDOM.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(true);
  expect(cm.focus).toHaveBeenCalledOnce();
  expect(cm.state.selection.eq(selection)).toBe(true);
  cm.contentDOM.dispatchEvent(new MouseEvent("contextmenu", { button: 2, bubbles: true, cancelable: true }));
  await nextTick();
  expect(document.querySelector('[role="menu"]')?.textContent).toContain("editor.copy");
  expect(document.querySelector('[role="menu"]')?.textContent).toContain("editor.cut");
});

it.each([
  [1, 12], [2, 7], [2, 5], [2, null],
])("does not intercept button %i at an unselected or unmapped position %s", async (button, position) => {
  const { cm, selection } = await multiSelectionFixture(1);
  vi.spyOn(cm, "posAtCoords").mockReturnValue(position);
  const down = new MouseEvent("mousedown", { button, bubbles: true, cancelable: true });
  cm.contentDOM.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(false);
  expect(cm.focus).not.toHaveBeenCalled();
  expect(cm.state.selection.eq(selection)).toBe(true);
});

it("preserves a single reversed selection on right click", async () => {
  const { cm } = await multiSelectionFixture();
  cm.dispatch({ selection: EditorSelection.single(3, 0) });
  const selection = cm.state.selection;
  vi.spyOn(cm, "posAtCoords").mockReturnValue(1);
  const down = new MouseEvent("mousedown", { button: 2, bubbles: true, cancelable: true });
  cm.contentDOM.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(true);
  expect(cm.state.selection.eq(selection)).toBe(true);
});

it("leaves gutter right click to the existing menu without relocating selections", async () => {
  const { cm, selection } = await multiSelectionFixture(1);
  const position = vi.spyOn(cm, "posAtCoords").mockReturnValue(1);
  const down = new MouseEvent("mousedown", { button: 2, bubbles: true, cancelable: true });
  cm.dom.querySelector(".cm-gutters")!.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(false);
  expect(position).not.toHaveBeenCalled();
  expect(cm.focus).not.toHaveBeenCalled();
  expect(cm.state.selection.eq(selection)).toBe(true);
});

async function clipboardFixture(action: string) {
  const request = deferred();
  const method = vi.mocked(
    action === "paste" ? navigator.clipboard.readText : navigator.clipboard.writeText,
  );
  method.mockReturnValueOnce(request.promise);
  mocks.fsReadFile.mockResolvedValueOnce("hello world");
  const store = useFileViewerStore();
  await store.open("a.txt");
  const wrapper = mount(FileViewer, {
    props: { tabId: store.activeId! },
    attachTo: document.body,
  });
  await flushPromises();
  const cm = editor(wrapper);
  cm.dispatch({ selection: { anchor: 0, head: 5 } });
  return { request, method, store, wrapper, cm };
}

it.each(["copy", "cut", "paste"])(
  "shows a pending %s request and prevents duplicate clipboard menu operations",
  async (action) => {
    const { request, method, wrapper } = await clipboardFixture(action);
    await clickEditorMenu(wrapper, action);
    expect(wrapper.get('[role="status"]').text()).toContain(`editor.clipboardPending.${action}`);
    expect(wrapper.attributes("aria-busy")).toBe("true");
    await wrapper.get("[data-file-viewer-host]").trigger("contextmenu");
    await flushPromises();
    for (const name of ["copy", "cut", "paste"]) {
      const button = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ).find((item) => item.textContent?.includes(`editor.${name}`))!;
      expect(button.disabled).toBe(true);
      button.click();
    }
    expect(method).toHaveBeenCalledOnce();
    request.reject(new Error("clipboard denied"));
    await flushPromises();
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
    expect(wrapper.attributes("aria-busy")).toBeUndefined();
  },
);

it.each(["copy", "cut", "paste"])(
  "reports a failed %s, keeps the text intact, and allows an explicit retry",
  async (action) => {
    const { request, method, store, wrapper, cm } = await clipboardFixture(action);
    await clickEditorMenu(wrapper, action);
    request.reject(new Error("clipboard denied"));
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain(`editor.clipboardFailed.${action}`);
    expect(wrapper.get('[role="alert"]').text()).toContain("clipboard denied");
    expect(store.tabs[0]!.text).toBe("hello world");
    const retry = deferred();
    method.mockReturnValueOnce(retry.promise);
    await wrapper.get("[data-clipboard-retry]").trigger("click");
    expect(method).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    cm.contentDOM.blur();
    retry.resolve(action === "paste" ? "new" : undefined);
    await flushPromises();
    expect(store.tabs[0]!.text).toBe(
      action === "copy" ? "hello world" : action === "cut" ? " world" : "new world",
    );
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    if (action !== "copy") {
      expect(undo(cm)).toBe(true);
      expect(store.tabs[0]!.text).toBe("hello world");
    }
  },
);

it.each(["copy", "cut", "paste"])(
  "does not attach an old %s error to another file or clear its pending request",
  async (action) => {
    const { request, method, store, wrapper } = await clipboardFixture(action);
    await clickEditorMenu(wrapper, action);
    await store.open("b.txt");
    await wrapper.setProps({ tabId: store.activeId! });
    editor(wrapper).dispatch({ selection: { anchor: 0, head: 4 } });
    const second = deferred();
    method.mockReturnValueOnce(second.promise);
    await clickEditorMenu(wrapper, action);
    request.reject(new Error("old clipboard failure"));
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.get('[role="status"]').text()).toContain(`editor.clipboardPending.${action}`);
    second.reject(new Error("current clipboard failure"));
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain("current clipboard failure");
    expect(wrapper.get('[role="alert"]').text()).not.toContain("old clipboard failure");
  },
);

it("does not read or write the clipboard just by mounting, focusing or opening its menu", async () => {
  const { wrapper, cm } = await clipboardFixture("paste");
  cm.focus();
  await wrapper.get("[data-file-viewer-host]").trigger("contextmenu");
  await flushPromises();
  expect(navigator.clipboard.readText).not.toHaveBeenCalled();
  expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
});

it.each(["edit", "selection", "close", "unmount"])(
  "does not publish a clipboard failure after %s invalidates its target",
  async (change) => {
    const { request, store, wrapper, cm } = await clipboardFixture("paste");
    await clickEditorMenu(wrapper, "paste");
    cm.contentDOM.blur();
    if (change === "edit") cm.dispatch({ changes: { from: 0, insert: "new " } });
    if (change === "selection") cm.dispatch({ selection: { anchor: 2 } });
    if (change === "close") store.closeTab(store.activeId!);
    if (change === "unmount") wrapper.unmount();
    await flushPromises();
    request.reject(new Error("obsolete clipboard failure"));
    await flushPromises();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(mocks.toast).not.toHaveBeenCalled();
  },
);

it.each(["edit", "selection"])("clears the old retry after a new %s", async (change) => {
  const { request, wrapper, cm } = await clipboardFixture("cut");
  await clickEditorMenu(wrapper, "cut");
  request.reject(new Error("clipboard failed"));
  await flushPromises();
  expect(wrapper.find("[data-clipboard-retry]").exists()).toBe(true);
  cm.contentDOM.blur();
  if (change === "edit") cm.dispatch({ changes: { from: 0, insert: "new " } });
  else cm.dispatch({ selection: { anchor: 2 } });
  await flushPromises();
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
});

it("disables retry during a disk restore and re-enables it after failure", async () => {
  const { request, wrapper, cm } = await clipboardFixture("paste");
  await clickEditorMenu(wrapper, "paste");
  request.reject(new Error("clipboard failed"));
  await flushPromises();
  const lock = beginWorktreeRestore("repo-A", ["a.txt"]);
  await flushPromises();
  expect(wrapper.get("[data-clipboard-retry]").attributes("disabled")).toBeDefined();
  expect(cm.state.readOnly).toBe(true);
  lock.release();
  await flushPromises();
  expect(wrapper.get("[data-clipboard-retry]").attributes("disabled")).toBeUndefined();
});

it("returns focus to the editor when dismissing the clipboard error", async () => {
  const { request, wrapper, cm } = await clipboardFixture("copy");
  await clickEditorMenu(wrapper, "copy");
  request.reject(new Error("clipboard failed"));
  await flushPromises();
  const button = wrapper.get('[role="alert"]').findAll("button")[1]!;
  (button.element as HTMLButtonElement).focus();
  await button.trigger("click");
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  expect(cm.hasFocus).toBe(true);
});

it("shows clipboard API unavailability as a failure instead of silently doing nothing", async () => {
  const { wrapper } = await clipboardFixture("paste");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  await clickEditorMenu(wrapper, "paste");
  expect(wrapper.get('[role="alert"]').text()).toContain("editor.clipboardFailed.paste");
  expect(wrapper.attributes("aria-busy")).toBeUndefined();
});

it.each(
  ["copy", "cut", "paste"].flatMap((action) =>
    ["switch", "close", "unmount", "loading"].map((change) => [action, change]),
  ),
)(
  "settles the %s menu handler after %s without waiting for the clipboard",
  async (action, change) => {
    const { request, store, wrapper, cm } = await clipboardFixture(action!);
    const handler = wrapper.vm as unknown as { runMenu(action: string): Promise<void> };
    let finished = false;
    const running = handler.runMenu(action!).then(() => {
      finished = true;
    });
    await flushPromises();
    expect(finished).toBe(false);
    expect(wrapper.get('[role="status"]').text()).toContain(`editor.clipboardPending.${action}`);
    const original = store.tabs[0]!;
    cm.contentDOM.blur();
    if (change === "switch") {
      await store.open("other.txt");
      await wrapper.setProps({ tabId: store.activeId! });
    } else if (change === "close") store.closeTab(original.id);
    else if (change === "unmount") wrapper.unmount();
    else original.loading = true;
    await flushPromises();
    expect(finished).toBe(true);
    await running;
    expect(original.text).toBe("hello world");
    // The browser operation itself may still settle later, including rejection.
    request.reject(new Error("late permission rejection"));
    await flushPromises();
    expect(original.text).toBe("hello world");
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(mocks.toast).not.toHaveBeenCalled();
  },
);

it("annotates saved lines, reloads ignoring whitespace and removes stale attribution on edit", async () => {
  const { wrapper } = await rollbackFixture();
  const lines = [1,2,3].map(line => ({line, author: "Ada", authorTime: 1700000000,
    sha: "a".repeat(40), summary: "first", originalPath: "a.txt", notCommitted: line === 2}));
  mocks.blameFile.mockResolvedValue({lines});
  await wrapper.get("[data-blame]").trigger("click");
  await flushPromises();
  expect(mocks.blameFile).toHaveBeenCalledWith({repoId:"repo-A",path:"repo-A",filePath:"a.txt",rev:"WORKTREE",ignoreWhitespace:false});
  expect(wrapper.get(".cm-blame button").attributes("title")).toContain("first");
  expect(wrapper.get(".cm-blame").text()).toContain("blame.local");
  await wrapper.get('input[type="checkbox"]').setValue(true);
  await flushPromises();
  expect(mocks.blameFile).toHaveBeenLastCalledWith(expect.objectContaining({ignoreWhitespace:true}));
  editor(wrapper).dispatch({changes:{from:0,insert:"edit"}});
  await nextTick();
  expect(wrapper.find(".cm-blame").exists()).toBe(false);
  expect(wrapper.get("[data-blame]").attributes("disabled")).toBeDefined();
});

it("discards a late blame after hiding it and rejects external edits", async () => {
  const {wrapper} = await rollbackFixture();
  const pending = deferred();
  mocks.blameFile.mockReturnValue(pending.promise);
  await wrapper.get("[data-blame]").trigger("click");
  await wrapper.get("[data-blame]").trigger("click");
  pending.reject(new Error("old"));
  await flushPromises();
  expect(wrapper.text()).not.toContain("old");
  mocks.blameFile.mockResolvedValue({lines:[]});
  mocks.fsReadFile.mockResolvedValue("different");
  await wrapper.get("[data-blame]").trigger("click");
  await flushPromises();
  expect(wrapper.text()).toContain("blame.changed");
});
