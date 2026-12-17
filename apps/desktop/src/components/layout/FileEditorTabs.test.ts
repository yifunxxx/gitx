import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createPinia, disposePinia, setActivePinia, type Pinia } from "pinia";
import { reactive } from "vue";
import { EditorView } from "@codemirror/view";
import { EditorSelection, EditorState, type Text } from "@codemirror/state";
import { redo, undo } from "@codemirror/commands";
import { getSearchQuery, openSearchPanel, SearchQuery, setSearchQuery } from "@codemirror/search";
import EditorTabs from "./EditorTabs.vue";
import { useFileViewerStore } from "@/stores/fileViewerStore";
import { beginWorktreeRestore } from "@/stores/worktreeRestoreEditors";
import { fileViewConfig } from "@/features/file/fileEditorState";

const m = vi.hoisted(() => ({
  workspace: {} as any,
  layout: {} as any,
  fsReadFile: vi.fn(),
  diffFile: vi.fn(),
  fileWriteWorktree: vi.fn(),
  stagedTextRead: vi.fn(),
  stagedTextSave: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => m.workspace }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => m.layout }));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => ({ refresh: m.refresh }) }));
vi.mock("@/stores/diffStore", () => ({
  useDiffStore: () => reactive({ tabs: [{ id: "diff", title: "Difference" }], activeId: "diff" }),
}));
vi.mock("@/stores/repoAtRevStore", () => ({
  useRepoAtRevStore: () =>
    reactive({ tabs: [{ id: "revision", title: "Revision" }], activeId: "revision" }),
}));
vi.mock("@/stores/historyStore", () => ({
  useHistoryStore: () => reactive({ tabs: [], activeId: null }),
}));
vi.mock("@/stores/compareStore", () => ({
  useCompareStore: () => reactive({ tabs: [], activeId: null }),
}));
vi.mock("@/stores/conflictsStore", () => ({
  useConflictsStore: () => reactive({ mergeTabs: [], activeMergeId: null }),
}));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock("vue-i18n", async (original) => ({
  ...(await original<typeof import("vue-i18n")>()),
  useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn() }));

let pinia: Pinia;
enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.clearAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
  m.workspace = reactive({
    repoPath: "C:/fixture",
    folderPath: "C:/fixture",
    repoId: "A",
    isRepo: true,
    roots: [],
    token: 1,
    navigationToken() {
      return this.token;
    },
    appliedOpenToken() {
      return this.token;
    },
  });
  m.layout = reactive({ activeEditorKind: "welcome" });
  m.fsReadFile.mockImplementation(async ({ filePath }) =>
    filePath === "a.txt" ? "one\r\ntwo\nthree\r" : "other\n",
  );
  m.diffFile.mockResolvedValue({ rightText: "", hunks: [] });
  m.fileWriteWorktree.mockResolvedValue(null);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  disposePinia(pinia);
  vi.unstubAllGlobals();
});

async function setup() {
  const files = useFileViewerStore();
  await files.open("a.txt");
  const a = files.tabs[0]!;
  await files.open("b.txt");
  const b = files.tabs[1]!;
  files.activeId = a.id;
  const wrapper = mount(EditorTabs, {
    attachTo: document.body,
    global: {
      stubs: {
        DiffViewer: true,
        FileHistoryView: true,
        RepoAtRevisionView: true,
        CompareView: true,
        MergeViewer: true,
        WelcomeView: true,
      },
    },
  });
  await flushPromises();
  const editor = () => EditorView.findFromDOM(wrapper.get(".cm-editor").element as HTMLElement)!;
  const activate = async (kind: string, id = "") => {
    const key = kind === "workspace" ? "workspace" : JSON.stringify([kind, id]);
    const button = wrapper
      .findAll("[data-editor-key]")
      .find((item) => item.attributes("data-editor-key") === key)!;
    await button.trigger("click");
    await flushPromises();
  };
  return { files, a, b, wrapper, editor, activate };
}

it.each(["file", "workspace", "repoAtRev", "diff"])(
  "preserves saved edits, selection and undo through actual %s tab navigation while releasing the hidden view",
  async (kind) => {
    const { files, a, b, wrapper, editor, activate } = await setup();
    const first = editor();
    first.dispatch({
      changes: { from: 0, to: 3, insert: "edited" },
      selection: { anchor: 2, head: 5 },
    });
    await files.save(a.id);
    const selection = first.state.selection;
    const destroy = vi.spyOn(first, "destroy");
    await activate(kind, kind === "file" ? b.id : kind === "repoAtRev" ? "revision" : "diff");
    expect(destroy).toHaveBeenCalledOnce();
    expect(first.dom.isConnected).toBe(false);
    expect(wrapper.findAll(".cm-editor")).toHaveLength(kind === "file" ? 1 : 0);
    await activate("file", a.id);
    const restored = editor();
    expect(restored).not.toBe(first);
    expect(restored.state.selection.eq(selection)).toBe(true);
    expect(undo(restored)).toBe(true);
    expect(a.text).toBe("one\r\ntwo\nthree\r");
    expect(a.dirty).toBe(true);
    expect(redo(restored)).toBe(true);
    expect(a.dirty).toBe(false);
  },
);

it("keeps independent undo and search state when returning between files", async () => {
  const { a, b, editor, activate } = await setup();
  editor().dispatch({
    changes: { from: 0, insert: "A " },
    effects: setSearchQuery.of(new SearchQuery({ search: "two", caseSensitive: true })),
  });
  openSearchPanel(editor());
  await activate("file", b.id);
  editor().dispatch({ changes: { from: 0, insert: "B " } });
  await activate("file", a.id);
  expect(getSearchQuery(editor().state).search).toBe("two");
  expect(getSearchQuery(editor().state).caseSensitive).toBe(true);
  expect(undo(editor())).toBe(true);
  expect(a.text).toBe("one\r\ntwo\nthree\r");
  expect(b.text).toBe("B other\n");
  await activate("file", b.id);
  expect(getSearchQuery(editor().state).search).toBe("");
  expect(undo(editor())).toBe(true);
  expect(b.text).toBe("other\n");
});

const multipleRanges = (mainIndex = 0) => EditorSelection.create([
  EditorSelection.range(3, 0),
  EditorSelection.cursor(5),
  EditorSelection.range(8, 13),
], mainIndex);

it.each(["file", "workspace", "repoAtRev", "diff"].flatMap((kind) =>
  [0, 1, 2].map((mainIndex) => [kind, mainIndex] as const),
))("retains every selection and its main range through %s navigation (%i)", async (kind, mainIndex) => {
  const { files, a, b, wrapper, editor, activate } = await setup();
  const first = editor();
  const selection = multipleRanges(mainIndex);
  first.dispatch({ selection });
  first.dispatch(first.state.replaceSelection("X"));
  await files.save(a.id);
  const afterEdit = first.state.selection;
  expect(afterEdit.ranges).toHaveLength(3);
  // Compare redo with the same history before any tab navigation. CodeMirror
  // may select inserted text on redo instead of restoring empty cursors.
  let control = first.state;
  undo({ state: control, dispatch: (tr) => { control = tr.state; } });
  redo({ state: control, dispatch: (tr) => { control = tr.state; } });
  const afterRedo = control.selection;
  const destroy = vi.spyOn(first, "destroy");
  await activate(kind, kind === "file" ? b.id : kind === "repoAtRev" ? "revision" : "diff");
  expect(destroy).toHaveBeenCalledOnce();
  expect(first.dom.isConnected).toBe(false);
  expect(wrapper.findAll(".cm-editor")).toHaveLength(kind === "file" ? 1 : 0);
  const snapshot = files.takeEditorSnapshot(a)!;
  expect(fileViewConfig.get(snapshot.state)).toEqual([]);
  expect(snapshot.state.facet(EditorView.updateListener)).toEqual([]);
  files.cacheEditorSnapshot(a, snapshot);
  await activate("file", a.id);
  expect(editor().state.selection.eq(afterEdit)).toBe(true);
  expect(editor().state.selection.mainIndex).toBe(mainIndex);
  expect(undo(editor())).toBe(true);
  expect(editor().state.selection.eq(selection)).toBe(true);
  expect(a.text).toBe("one\r\ntwo\nthree\r");
  expect(redo(editor())).toBe(true);
  expect(editor().state.selection.eq(afterRedo)).toBe(true);
  expect(a.dirty).toBe(false);
});

it.each(["before", "after"])("retains multiple ranges when returning %s another file finishes loading", async (when) => {
  const { files, a, editor, activate } = await setup();
  const selection = multipleRanges(1);
  editor().dispatch({ selection });
  let finish!: (text: string) => void;
  m.fsReadFile.mockReturnValueOnce(new Promise<string>((resolve) => { finish = resolve; }));
  const opening = files.open("loading.txt");
  await flushPromises();
  if (when === "after") { finish("loaded\n"); await opening; }
  await activate("file", a.id);
  expect(editor().state.selection.eq(selection)).toBe(true);
  if (when === "before") { finish("loaded\n"); await opening; }
  await flushPromises();
  expect(files.activeId).toBe(a.id);
  expect(editor().state.selection.eq(selection)).toBe(true);
});

it("replaces restored multiple ranges only when a new search reveal explicitly requests it", async () => {
  const { files, a, editor, activate } = await setup();
  editor().dispatch({ selection: multipleRanges(2) });
  await activate("workspace");
  await files.open("a.txt", { folderPath: "C:/fixture", line: 2, column: 2 });
  await flushPromises();
  expect(editor().state.selection.ranges).toHaveLength(1);
  expect(editor().state.selection.main.head).toBe(5);
  expect(a.reveal).toBeUndefined();
});

it("consumes a search reveal once and honors a new target after restoring a tab", async () => {
  const { files, a, b, editor, activate } = await setup();
  await files.open("a.txt", { folderPath: "C:/fixture", line: 2, column: 2 });
  await flushPromises();
  expect(editor().state.selection.main.head).toBe(5);
  // happy-dom emits selectionchange synchronously during CodeMirror updates.
  editor().contentDOM.blur();
  editor().dispatch({ selection: { anchor: 1 } });
  await activate("file", b.id);
  await activate("file", a.id);
  expect(editor().state.selection.main.head).toBe(1);
  await activate("workspace");
  await files.open("a.txt", { folderPath: "C:/fixture", line: 3, column: 3 });
  await flushPromises();
  expect(editor().state.selection.main.head).toBe(10);
});

it("does not recover a closed tab's old undo stack when the same path and id reopen", async () => {
  const { files, a, b, editor, activate } = await setup();
  editor().dispatch({ changes: { from: 0, insert: "old " } });
  await activate("file", b.id);
  files.closeTab(a.id);
  m.fsReadFile.mockResolvedValueOnce("reopened\n");
  await files.open("a.txt");
  await flushPromises();
  expect(files.activeId).toBe(a.id);
  expect(editor().state.doc.toString()).toBe("reopened\n");
  expect(undo(editor())).toBe(false);
});

it("uses new externally supplied text instead of restoring stale history", async () => {
  const { files, a, editor, activate } = await setup();
  editor().dispatch({ changes: { from: 0, insert: "old " } });
  await activate("workspace");
  files.setDocument(a.id, "external replacement\n");
  await activate("file", a.id);
  expect(editor().state.doc.toString()).toBe("external replacement\n");
  expect(undo(editor())).toBe(false);
});

it("retains the original editor while another file is still loading", async () => {
  const { files, a, wrapper, editor, activate } = await setup();
  editor().dispatch({ changes: { from: 0, insert: "draft " }, selection: { anchor: 4 } });
  let finish!: (value: string) => void;
  m.fsReadFile.mockReturnValueOnce(
    new Promise<string>((resolve) => {
      finish = resolve;
    }),
  );
  const opening = files.open("loading.txt");
  await flushPromises();
  expect(wrapper.findAll(".cm-editor")).toHaveLength(0);
  await activate("file", a.id);
  expect(editor().state.selection.main.head).toBe(4);
  expect(undo(editor())).toBe(true);
  finish("loaded\n");
  await opening;
  await flushPromises();
  expect(files.activeId).toBe(a.id);
  expect(editor().state.doc.toString()).toBe("one\ntwo\nthree\n");
});

it("captures scroll while the old editor is attached before a loading tab removes its host", async () => {
  const { files, a, wrapper, editor, activate } = await setup();
  const first = editor();
  first.dispatch({ changes: { from: 0, insert: "draft " }, selection: { anchor: 2, head: 5 } });
  const selection = first.state.selection;
  const captures: boolean[] = [];
  const snapshot = first.scrollSnapshot.bind(first);
  vi.spyOn(first, "scrollSnapshot").mockImplementation(() => {
    captures.push(first.dom.isConnected);
    return snapshot();
  });
  let finish!: (value: string) => void;
  m.fsReadFile.mockReturnValueOnce(new Promise<string>((resolve) => (finish = resolve)));
  const opening = files.open("loading.txt");
  await flushPromises();
  expect(wrapper.findAll(".cm-editor")).toHaveLength(0);
  expect(captures).toEqual([true]);
  finish("loaded\n");
  await opening;
  await activate("file", a.id);
  expect(editor().state.selection.eq(selection)).toBe(true);
  expect(undo(editor())).toBe(true);
  expect(a.dirty).toBe(false);
});

it("keeps undo relative to the completed save when saving finishes in a hidden tab", async () => {
  const { files, a, editor, activate } = await setup();
  editor().dispatch({ changes: { from: 0, insert: "saved " } });
  let finish!: () => void;
  m.fileWriteWorktree.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const saving = files.save(a.id);
  await activate("workspace");
  finish();
  await saving;
  await activate("file", a.id);
  expect(a.dirty).toBe(false);
  expect(undo(editor())).toBe(true);
  expect(a.dirty).toBe(true);
  expect(a.text).toBe("one\r\ntwo\nthree\r");
});

it("preserves a renamed hidden file's history and saves to its new destination", async () => {
  const { files, a, editor, activate } = await setup();
  editor().dispatch({ changes: { from: 0, insert: "draft " } });
  await activate("workspace");
  files.applyFileMutation("C:/fixture", "rename", [{ path: "a.txt", destination: "renamed.txt" }]);
  await activate("file", a.id);
  expect(undo(editor())).toBe(true);
  expect(a.dirty).toBe(false);
  expect(redo(editor())).toBe(true);
  await files.save(a.id);
  expect(m.fileWriteWorktree).toHaveBeenCalledWith(
    expect.objectContaining({ filePath: "renamed.txt", content: "draft one\r\ntwo\nthree\r" }),
  );
});

it("reapplies temporary write protection when returning to a cached editor", async () => {
  const { files, a, editor, activate } = await setup();
  editor().dispatch({ changes: { from: 0, insert: "saved " } });
  await files.save(a.id);
  await activate("workspace");
  const restore = beginWorktreeRestore("C:/fixture", ["a.txt"]);
  await activate("file", a.id);
  expect(editor().state.facet(EditorState.readOnly)).toBe(true);
  expect(undo(editor())).toBe(false);
  restore.release();
  expect(editor().state.facet(EditorState.readOnly)).toBe(false);
  expect(undo(editor())).toBe(true);
});

it.each(["generation", "navigation", "disposal"])(
  "invalidates hidden state after %s",
  async (kind) => {
    const { files, a, editor, activate } = await setup();
    editor().dispatch({ changes: { from: 0, insert: "draft " } });
    await activate("workspace");
    if (kind === "generation") a.loadGeneration++;
    if (kind === "navigation") m.workspace.token++;
    if (kind === "disposal") disposePinia(pinia);
    expect(files.takeEditorSnapshot(a)).toBeUndefined();
  },
);

it("drops component callbacks from hidden state and releases it when its tab closes", async () => {
  const { files, a, wrapper, editor, activate } = await setup();
  const destroy = vi.spyOn(editor(), "destroy");
  await activate("workspace");
  const snapshot = files.takeEditorSnapshot(a)!;
  expect(snapshot).toBeTruthy();
  expect(fileViewConfig.get(snapshot.state)).toEqual([]);
  expect(snapshot.state.facet(EditorView.updateListener)).toEqual([]);
  expect(destroy).toHaveBeenCalledOnce();
  expect(wrapper.findAll(".cm-editor")).toHaveLength(0);
  files.cacheEditorSnapshot(a, snapshot);
  files.closeTab(a.id);
  expect(files.takeEditorSnapshot(a)).toBeUndefined();
  files.cacheEditorSnapshot(a, snapshot);
  expect(files.takeEditorSnapshot(a)).toBeUndefined();
});

it.each(["lf", "crlf", "mixed"].flatMap((kind) => [false, true].map(dirty => [kind, dirty] as const)))(
  "does not serialize a %s file when repeatedly switching tabs (dirty: %s)",
  async (kind, dirty) => {
    const text = "\uFEFF" + Array.from({ length: 4000 }, (_, i) => "word ".repeat(20) +
      (kind === "mixed" ? ["\n", "\r\n", "\r"][i % 3] : kind === "crlf" ? "\r\n" : "\n")).join("");
    m.fsReadFile.mockResolvedValue(text);
    const { a, editor, activate } = await setup();
    if (dirty) editor().dispatch({ changes: { from: 1, insert: "draft " }, selection: { anchor: 4 } });
    const doc = editor().state.doc, selection = editor().state.selection;
    const prototype = Object.getPrototypeOf(doc), original = prototype.sliceString;
    let readCharacters = 0, depth = 0;
    const spy = vi.spyOn(prototype, "sliceString").mockImplementation(function(this: Text, ...args: any[]) {
      if (!depth && this.length > 100_000) readCharacters += (args[1] ?? this.length) - (args[0] ?? 0);
      depth++;
      try { return original.apply(this, args); } finally { depth--; }
    });
    for (let i = 0; i < 5; i++) {
      await activate("workspace");
      await activate("file", a.id);
      expect(editor().state.doc).toBe(doc);
      expect(editor().state.selection.eq(selection)).toBe(true);
      expect(a.dirty).toBe(dirty);
    }
    spy.mockRestore();
    expect(readCharacters).toBeLessThan(doc.length);
    if (dirty) expect(undo(editor())).toBe(true);
    expect(a.text).toBe(text);
    expect(a.dirty).toBe(false);
  },
);

it.each([false, true])("validates external cached text byte-for-byte (only separators differ: %s)", async different => {
  const { files, a, editor, activate } = await setup();
  editor().dispatch({ changes: { from: 0, insert: "draft " } });
  const draft = a.text;
  await activate("workspace");
  const supplied = different ? draft.replace(/\r\n|\r/g, "\n") : draft;
  files.setDocument(a.id, supplied);
  await activate("file", a.id);
  expect(a.text).toBe(supplied);
  expect(undo(editor())).toBe(!different);
  if (!different) expect(a.text).toBe("one\r\ntwo\nthree\r");
});

it("opens a separate staged source editor and saves without touching the worktree", async () => {
  const { files, a, wrapper, editor } = await setup();
  m.stagedTextRead.mockResolvedValue({ text: "staged\r\ncontent\n", version: "index-before" });
  m.stagedTextSave.mockResolvedValue("index-after");
  const diskReads = m.fsReadFile.mock.calls.length;
  await files.openStaged(a.path);
  await flushPromises();
  const staged = files.tabs.find((tab) => tab.source === "index")!;
  expect(staged.id).not.toBe(a.id);
  expect(files.activeId).toBe(staged.id);
  expect(wrapper.text()).toContain("editor.stagedBanner");
  expect(m.fsReadFile).toHaveBeenCalledTimes(diskReads);
  expect(m.stagedTextRead).toHaveBeenCalledWith({ path: "C:/fixture", filePath: "a.txt" });
  const view = editor();
  view.dispatch({ changes: { from: 0, to: 6, insert: "edited" } });
  expect(staged.dirty).toBe(true);
  expect(await files.saveActive()).toBe(true);
  expect(m.stagedTextSave).toHaveBeenCalledWith({
    path: "C:/fixture", filePath: "a.txt", text: "edited\r\ncontent\n", version: "index-before",
  });
  expect(staged.stagedVersion).toBe("index-after");
  expect(staged.dirty).toBe(false);
  expect(a.text).toBe("one\r\ntwo\nthree\r");
  expect(m.fileWriteWorktree).not.toHaveBeenCalled();
  expect(files.affectedByFiles("C:/fixture", ["a.txt"])).toEqual([a]);
  files.applyFileMutation("C:/fixture", "rename", [{ path: "a.txt", destination: "c.txt" }]);
  expect(staged.path).toBe("a.txt");
});

it("retains the staged draft when a competing write or a subsequent reload fails", async () => {
  const { files } = await setup();
  m.stagedTextRead.mockResolvedValueOnce({ text: "base\n", version: "base" });
  m.stagedTextSave.mockRejectedValueOnce(new Error("Index changed externally"));
  await files.openStaged("a.txt");
  const tab = files.tabs.find((entry) => entry.source === "index")!;
  files.setDocument(tab.id, "draft\n");
  expect(await files.save(tab.id)).toBe(false);
  expect(tab.dirty).toBe(true);
  expect(tab.stagedSaveError).toContain("Index changed externally");
  await files.reloadStaged(tab.id, "older draft\n");
  expect(m.stagedTextRead).toHaveBeenCalledTimes(1);
  m.stagedTextRead.mockRejectedValueOnce(new Error("Cannot read index"));
  await files.reloadStaged(tab.id, "draft\n");
  expect(tab.text).toBe("draft\n");
  expect(tab.dirty).toBe(true);
  expect(tab.stagedVersion).toBe("base");
  expect(tab.stagedSaveError).toContain("Cannot read index");
  m.stagedTextRead.mockResolvedValueOnce({ text: "fresh\n", version: "fresh" });
  await files.reloadStaged(tab.id, "draft\n");
  expect(tab.text).toBe("fresh\n");
  expect(tab.dirty).toBe(false);
  expect(tab.stagedVersion).toBe("fresh");
});
