import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { reactive } from "vue";
import { EditorView } from "@codemirror/view";
import { Transaction, type Text } from "@codemirror/state";
import { isolateHistory, redo, undo } from "@codemirror/commands";
import FileViewer from "./FileViewer.vue";
import { useFileViewerStore } from "@/stores/fileViewerStore";

const mocks = vi.hoisted(() => ({
  fsReadFile: vi.fn(),
  fsWriteFile: vi.fn(),
  fileWriteWorktree: vi.fn(),
  diffFile: vi.fn(),
  workspace: {} as any,
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => ({ activeEditorKind: "file" }) }));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => ({ refresh: vi.fn() }) }));
vi.mock("vue-i18n", async (original) => ({
  ...(await original<typeof import("vue-i18n")>()),
  useI18n: () => ({ t: (key: string) => key }),
}));

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.resetAllMocks();
  setActivePinia(createPinia());
  mocks.workspace = reactive({
    repoPath: "C:/repo",
    repoId: "repo",
    isRepo: true,
    navigationToken: () => 1,
  });
  mocks.fsWriteFile.mockResolvedValue(null);
  mocks.fileWriteWorktree.mockResolvedValue(null);
  mocks.diffFile.mockResolvedValue({ rightText: "", hunks: [] });
});
afterEach(() => vi.restoreAllMocks());

async function setup(text: string) {
  mocks.fsReadFile.mockResolvedValue(text);
  const store = useFileViewerStore();
  await store.open("note.txt", { folderPath: "C:/plain" });
  const tab = store.tabs[0]!;
  const wrapper = mount(FileViewer, { props: { tabId: tab.id } });
  await flushPromises();
  const view = EditorView.findFromDOM(wrapper.get(".cm-editor").element as HTMLElement)!;
  return { store, tab, wrapper, view };
}

it.each(["\n", "\r\n", "mixed"])(
  "does not serialize the whole %s file on each edit or undo",
  async (ending) => {
    const text =
      "\uFEFF" +
      Array.from(
        { length: 3000 },
        (_, i) => "a".repeat(100) + (ending === "mixed" ? ["\n", "\r\n", "\r"][i % 3] : ending),
      ).join("");
    const { view, tab } = await setup(text);
    const prototype = Object.getPrototypeOf(view.state.doc);
    const original = prototype.sliceString;
    let serializedCharacters = 0;
    const spy = vi.spyOn(prototype, "sliceString").mockImplementation(function (
      this: Text,
      ...args: any[]
    ) {
      if (this.length > 100_000) serializedCharacters += (args[1] ?? this.length) - (args[0] ?? 0);
      return original.apply(this, args);
    });
    // Same-length edits exercise exact dirty comparison, including late changes.
    for (let i = 0; i < 12; i++) {
      const from = view.state.doc.length - 2;
      view.dispatch({
        changes: { from, to: from + 1, insert: "Z" },
        annotations: Transaction.userEvent.of("input"),
      });
      expect(tab.dirty).toBe(true);
      expect(undo(view)).toBe(true);
      expect(tab.dirty).toBe(false);
    }
    expect(serializedCharacters).toBeLessThan(view.state.doc.length);
    spy.mockRestore();
    expect(tab.text).toBe(text);
    expect(tab.baseline).toBe(text);
  },
);

it.each(["\uFEFFa\r\nb\rc\n", "a\nb\n", ""])(
  "saves immediately and keeps newer edits dirty while saving %j",
  async (text) => {
    const { store, tab, view } = await setup(text);
    let finish!: () => void;
    mocks.fsWriteFile.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    view.dispatch({ changes: { from: view.state.doc.length, insert: "first" } });
    const saving = store.save(tab.id);
    expect(mocks.fsWriteFile).toHaveBeenCalledWith(
      expect.objectContaining({ content: text + "first" }),
    );
    view.dispatch({
      changes: { from: view.state.doc.length - 5, to: view.state.doc.length, insert: "later" },
      annotations: isolateHistory.of("full"),
    });
    finish();
    expect(await saving).toBe(true);
    expect(tab.baseline).toBe(text + "first");
    expect(tab.text).toBe(text + "later");
    expect(tab.dirty).toBe(true);
    expect(undo(view)).toBe(true);
    expect(tab.text).toBe(text + "first");
    expect(tab.dirty).toBe(false);
    expect(redo(view)).toBe(true);
    expect(await store.save(tab.id)).toBe(true);
    expect(tab.baseline).toBe(text + "later");
    expect(tab.dirty).toBe(false);
  },
);

it("retains the draft, selection and undo when hidden without an earlier text read", async () => {
  const { store, tab, wrapper, view } = await setup("\uFEFFone\r\ntwo\rthree\n");
  view.dispatch({ changes: { from: 1, to: 4, insert: "new" }, selection: { anchor: 3 } });
  expect(tab.dirty).toBe(true);
  wrapper.unmount();
  const next = mount(FileViewer, { props: { tabId: tab.id } });
  await flushPromises();
  const restored = EditorView.findFromDOM(next.get(".cm-editor").element as HTMLElement)!;
  expect(restored.state.selection.main.head).toBe(3);
  expect(await store.save(tab.id)).toBe(true);
  expect(mocks.fsWriteFile).toHaveBeenLastCalledWith(
    expect.objectContaining({ content: "\uFEFFnew\r\ntwo\rthree\n" }),
  );
  expect(undo(restored)).toBe(true);
  expect(tab.text).toBe("\uFEFFone\r\ntwo\rthree\n");
  expect(tab.dirty).toBe(true);
});

it("distinguishes changed line endings from equal normalized text", async () => {
  const { store, tab, view } = await setup("a\r\nb\nc\r");
  // Reinsert a later LF using the preferred CRLF, without changing normalized text.
  view.dispatch({ changes: { from: 3, to: 4, insert: "\n" } });
  expect(tab.dirty).toBe(true);
  expect(await store.save(tab.id)).toBe(true);
  expect(mocks.fsWriteFile).toHaveBeenLastCalledWith(
    expect.objectContaining({ content: "a\r\nb\r\nc\r" }),
  );
  expect(undo(view)).toBe(true);
  expect(tab.text).toBe("a\r\nb\nc\r");
  expect(tab.dirty).toBe(true);
});

it("does not consume a newer unsaved draft after deletion confirmation", async () => {
  const { store, tab, view } = await setup("base");
  view.dispatch({ changes: { from: 0, to: 4, insert: "old!" } });
  const confirmed = new Map([[tab, tab.text]]);
  view.dispatch({ changes: { from: 0, to: 4, insert: "new!" } });
  store.applyFileMutation(
    "C:/plain",
    "delete",
    [{ path: "note.txt", destination: null }],
    confirmed,
  );
  expect(store.tabs).toContain(tab);
  expect(tab.deletedOnDisk).toBe(true);
  expect(tab.text).toBe("new!");
  expect(await store.save(tab.id)).toBe(false);
});

it("keeps exact dirty state when retyping the saved bytes without undo", async () => {
  const { tab, view } = await setup("\uFEFFalpha\r\nbeta\ngamma\r");
  view.dispatch({ changes: { from: 7, to: 11, insert: "BETA" } });
  expect(tab.dirty).toBe(true);
  view.dispatch({ changes: { from: 7, to: 11, insert: "beta" } });
  expect(tab.dirty).toBe(false);
  expect(tab.text).toBe(tab.baseline);
});

it("retains dirty state and allows immediate retry after a failed write", async () => {
  const { store, tab, view } = await setup("a\r\nb\n");
  mocks.fsWriteFile.mockRejectedValueOnce(new Error("write failed"));
  view.dispatch({ changes: { from: 0, to: 1, insert: "A" } });
  expect(await store.save(tab.id)).toBe(false);
  expect(tab.dirty).toBe(true);
  expect(tab.baseline).toBe("a\r\nb\n");
  expect(await store.save(tab.id)).toBe(true);
  expect(tab.baseline).toBe("A\r\nb\n");
  expect(tab.dirty).toBe(false);
});
