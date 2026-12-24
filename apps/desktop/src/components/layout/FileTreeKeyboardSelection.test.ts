import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { reactive } from "vue";
import FileToolWindow from "./FileToolWindow.vue";
import { activeFileDrag } from "@/features/file-tree/fileDrag";
import { useFileTreeStore } from "@/stores/fileTreeStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import type { FsEntry } from "@/lib/backend";

const m = vi.hoisted(() => ({
  backend: { workspaceOpen: vi.fn(), workspaceRecent: vi.fn(), fsReadDir: vi.fn() },
  run: vi.fn(),
  open: vi.fn(),
  clipboard: vi.fn(),
  settings: { settings: { compactFileTree: false } },
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m.backend }));
vi.mock("vue-i18n", async (original) => ({
  ...(await original<typeof import("vue-i18n")>()),
  useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => m.settings }));
vi.mock("@/stores/layoutStore", () => ({
  useLayoutStore: () => ({
    activeLeftTab: "file",
    leftOpen: true,
    activeEditorKind: "welcome",
    showLeftTab: vi.fn(),
  }),
}));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => ({ snapshot: null }) }));
vi.mock("@/stores/fileViewerStore", () => ({
  useFileViewerStore: () => ({ open: m.open, tabs: [], activeId: null }),
}));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({ tabs: [], activeId: null }) }));
vi.mock("@/stores/fileOperationsStore", () => ({
  useFileOperationsStore: () => ({ busy: false, run: m.run }),
}));
vi.mock("@/stores/historyStore", () => ({ useHistoryStore: () => ({}) }));
vi.mock("@/features/commit/openChangeDiff", () => ({ openChangeDiff: vi.fn() }));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));
vi.mock("@/lib/backend/bindings", () => ({ commands: {} }));
vi.mock("@/lib/utils", async (original) => ({
  ...(await original<typeof import("@/lib/utils")>()),
  isTauri: () => false,
}));

let pinia: ReturnType<typeof createPinia>;
let wrapper: VueWrapper;
let files: ReturnType<typeof useFileTreeStore>;
const entry = (path: string, kind: "file" | "directory" = "file"): FsEntry => ({
  path,
  name: path.split("/").at(-1)!,
  kind,
});
const row = (path: string) => wrapper.get(`[role="treeitem"][data-path="${path}"]`);
const tree = () => wrapper.get('[role="tree"]');
const command = (key: string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
    (button) => button.textContent === key,
  )!;
async function deselectLast() {
  await row("a.txt").trigger("click");
  await row("b.txt").trigger("click", { ctrlKey: true });
  await row("b.txt").trigger("click", { ctrlKey: true });
  expect(files.selectedPath).toBe("b.txt");
  expect(files.selectedPaths).toEqual(["a.txt"]);
  expect(row("a.txt").attributes("aria-selected")).toBe("true");
  expect(row("b.txt").attributes("aria-selected")).toBe("false");
}
beforeEach(async () => {
  vi.resetAllMocks();
  m.settings = reactive({ settings: { compactFileTree: false } });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(m.clipboard);
  pinia = createPinia();
  setActivePinia(pinia);
  m.backend.workspaceOpen.mockResolvedValue({
    path: "C:/plain",
    isRepo: false,
    gitDir: null,
    toplevel: null,
  });
  m.backend.workspaceRecent.mockResolvedValue({ paths: [] });
  m.backend.fsReadDir.mockResolvedValue([
    entry("first", "directory"),
    entry("a.txt"),
    entry("b.txt"),
  ]);
  await useWorkspaceStore().openFolder("C:/plain");
  files = useFileTreeStore();
  await files.loadRoot();
  wrapper = mount(FileToolWindow, { attachTo: document.body, global: { plugins: [pinia] } });
  await flushPromises();
});
afterEach(() => {
  wrapper?.unmount();
  disposePinia(pinia);
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("renames the sole selected file after Ctrl deselects the focused file", async () => {
  await deselectLast();
  await tree().trigger("keydown", { key: "F2" });
  expect(m.run).toHaveBeenCalledExactlyOnceWith("rename", ["a.txt"]);
});

it.each([{ key: "F10", shiftKey: true }, { key: "ContextMenu" }])(
  "makes the keyboard context target match the mouse context selection (%j)",
  async (keys) => {
    await deselectLast();
    await tree().trigger("keydown", keys);
    await flushPromises();
    expect(files.selectedPaths).toEqual(["b.txt"]);
    command("commitTw.copyRelativePath").click();
    await flushPromises();
    expect(m.clipboard).toHaveBeenCalledExactlyOnceWith("b.txt");
  },
);

it("moves focus to a surviving selection after external removal before F2", async () => {
  await row("a.txt").trigger("click");
  await row("b.txt").trigger("click", { ctrlKey: true });
  m.backend.fsReadDir.mockResolvedValue([entry("first", "directory"), entry("a.txt")]);
  await files.refreshExpanded();
  await flushPromises();
  expect(files.selectedPaths).toEqual(["a.txt"]);
  expect(files.selectedPath).toBe("a.txt");
  expect(tree().attributes("aria-activedescendant")).toBe(row("a.txt").attributes("id"));
  await tree().trigger("keydown", { key: "F2" });
  expect(m.run).toHaveBeenCalledExactlyOnceWith("rename", ["a.txt"]);
});

it("does not create inside an unrelated first directory after filtering the focus away", async () => {
  await row("b.txt").trigger("click");
  await wrapper.get('input[type="search"]').setValue("first");
  expect(files.selectedPaths).toEqual([]);
  expect(files.selectedPath).toBeNull();
  await wrapper.get('[aria-label="fileOps.createFile"]').trigger("click");
  expect(m.run).toHaveBeenCalledExactlyOnceWith("createFile", [""]);
});

it("does not restore a hidden Shift selection anchor when the filter is cleared", async () => {
  await row("b.txt").trigger("click");
  await wrapper.get('input[type="search"]').setValue("first");
  await wrapper.get('input[type="search"]').setValue("");
  await row("a.txt").trigger("click", { shiftKey: true });
  expect(files.selectedPaths).toEqual(["a.txt"]);
});

it("keeps a keyboard menu's existing multi-selection when its focused row remains selected", async () => {
  await row("a.txt").trigger("click");
  await row("b.txt").trigger("click", { ctrlKey: true });
  await tree().trigger("keydown", { key: "F10", shiftKey: true });
  await flushPromises();
  expect(files.selectedPaths).toEqual(["a.txt", "b.txt"]);
  expect(command("fileOps.rename").disabled).toBe(true);
  command("commitTw.copyRelativePath").click();
  await flushPromises();
  expect(m.clipboard).toHaveBeenCalledExactlyOnceWith("a.txt\nb.txt");
});

it("ignores F2 with no selected files and preserves the active unselected row", async () => {
  await row("a.txt").trigger("click");
  await row("a.txt").trigger("click", { ctrlKey: true });
  expect(files.selectedPaths).toEqual([]);
  await tree().trigger("keydown", { key: "F2" });
  expect(m.run).not.toHaveBeenCalled();
  expect(files.selectedPath).toBe("a.txt");
});

it("selects the active first row before a keyboard menu when no selection exists", async () => {
  expect(files.selectedPaths).toEqual([]);
  await tree().trigger("keydown", { key: "ContextMenu" });
  await flushPromises();
  expect(files.selectedPaths).toEqual(["first"]);
  command("fileOps.rename").click();
  await flushPromises();
  expect(m.run).toHaveBeenCalledExactlyOnceWith("rename", ["first"]);
});

it("keeps ArrowLeft collapse focused and selected on the parent", async () => {
  m.backend.fsReadDir.mockResolvedValue([entry("first/child.txt")]);
  await row("first").trigger("click");
  await flushPromises();
  await row("first/child.txt").trigger("click");
  await tree().trigger("keydown", { key: "ArrowLeft" });
  await tree().trigger("keydown", { key: "ArrowLeft" });
  expect(files.rows.map((row) => row.path)).toEqual(["first", "a.txt", "b.txt"]);
  expect(files.selectedPath).toBe("first");
  expect(files.selectedPaths).toEqual(["first"]);
});

it("selects the collapsed parent when an external collapse hides a focused child", async () => {
  m.backend.fsReadDir.mockResolvedValue([entry("first/child.txt")]);
  await row("first").trigger("click");
  await flushPromises();
  await row("first/child.txt").trigger("click");
  files.collapse("first");
  await flushPromises();
  expect(files.selectedPath).toBe("first");
  expect(files.selectedPaths).toEqual(["first"]);
});

async function compactFixture() {
  m.settings.settings.compactFileTree = true;
  m.backend.fsReadDir.mockImplementation(async ({ dir }: { dir: string }) => {
    const entries: Record<string, FsEntry[]> = {
      "": [entry("first", "directory"), entry("src", "directory"), entry("tail.txt")],
      first: [],
      src: [entry("src/one", "directory")],
      "src/one": [entry("src/one/two", "directory")],
      "src/one/two": [entry("src/one/two/file.txt")],
    };
    return entries[dir] ?? [];
  });
  await files.refreshExpanded();
  await flushPromises();
}

it("continues keyboard navigation through newly compacted directory rows", async () => {
  await compactFixture();
  // Ctrl selection leaves the directory closed, so Right owns the expansion.
  await row("src").trigger("click", { ctrlKey: true });
  for (const path of ["src/one", "src/one/two"]) {
    await tree().trigger("keydown", { key: "ArrowRight" });
    await flushPromises();
    expect(files.selectedPaths).toEqual([path]);
    expect(files.selectedPath).toBe(path);
    expect(row(path).attributes("aria-selected")).toBe("true");
    expect(tree().attributes("aria-activedescendant")).toBe(row(path).attributes("id"));
  }
  await tree().trigger("keydown", { key: "ArrowRight" });
  await flushPromises();
  await tree().trigger("keydown", { key: "ArrowRight" });
  expect(files.selectedPath).toBe("src/one/two/file.txt");
});

it("keeps a compacted mouse selection as the rename and Shift-range target", async () => {
  await compactFixture();
  await row("src").trigger("click");
  await flushPromises();
  await tree().trigger("keydown", { key: "F2" });
  expect(m.run).toHaveBeenCalledExactlyOnceWith("rename", ["src/one"]);
  await row("tail.txt").trigger("click", { shiftKey: true });
  expect(files.selectedPaths).toEqual(["src/one", "tail.txt"]);
});

it("merges only selected aliases when enabling compaction on a loaded chain", async () => {
  await compactFixture();
  m.settings.settings.compactFileTree = false;
  await files.expand("src");
  await files.expand("src/one");
  await flushPromises();
  files.select("first");
  files.select("src", { toggle: true });
  files.select("src/one", { toggle: true });
  m.settings.settings.compactFileTree = true;
  await flushPromises();
  expect(files.selectedPaths).toEqual(["first", "src/one/two"]);
  expect(files.selectedPath).toBe("src/one/two");
  await row("tail.txt").trigger("click", { shiftKey: true });
  expect(files.selectedPaths).toEqual(["src/one/two", "tail.txt"]);
});

it("does not restore a deselected compact focus into the batch selection", async () => {
  await compactFixture();
  files.select("tail.txt");
  files.select("src", { toggle: true });
  files.select("src", { toggle: true });
  await files.expand("src");
  await flushPromises();
  expect(files.selectedPaths).toEqual(["tail.txt"]);
  expect(files.selectedPath).toBe("src/one");
  await tree().trigger("keydown", { key: "F2" });
  expect(m.run).toHaveBeenCalledExactlyOnceWith("rename", ["tail.txt"]);
});

it("keeps a newer selection when a slow directory read compacts the old row", async () => {
  await compactFixture();
  let finish!: (entries: FsEntry[]) => void;
  m.backend.fsReadDir.mockImplementationOnce(
    () =>
      new Promise<FsEntry[]>((resolve) => {
        finish = resolve;
      }),
  );
  await row("src").trigger("click");
  await row("tail.txt").trigger("click");
  finish([entry("src/one", "directory")]);
  await flushPromises();
  expect(files.selectedPath).toBe("tail.txt");
  expect(files.selectedPaths).toEqual(["tail.txt"]);
  expect(row("src/one").attributes("aria-selected")).toBe("false");
});

it("does not revive a filtered compact selection and retains a visible leaf when expanded", async () => {
  await compactFixture();
  await row("src").trigger("click");
  await flushPromises();
  m.settings.settings.compactFileTree = false;
  await flushPromises();
  expect(files.selectedPaths).toEqual(["src/one"]);
  await wrapper.get('input[type="search"]').setValue("tail");
  m.settings.settings.compactFileTree = true;
  await wrapper.get('input[type="search"]').setValue("");
  expect(files.selectedPaths).toEqual([]);
  expect(files.selectedPath).toBeNull();
  await row("tail.txt").trigger("click", { shiftKey: true });
  expect(files.selectedPaths).toEqual(["tail.txt"]);
});

it.each(["initial", "deselected", "filtered", "removed"])(
  "does not delete an unselected fallback row when selection is %s",
  async (reason) => {
    if (reason !== "initial") await row("b.txt").trigger("click");
    if (reason === "deselected") await row("b.txt").trigger("click", { ctrlKey: true });
    if (reason === "filtered") await wrapper.get('input[type="search"]').setValue("first");
    if (reason === "removed") {
      m.backend.fsReadDir.mockResolvedValue([entry("first", "directory"), entry("a.txt")]);
      await files.refreshExpanded();
      await flushPromises();
    }
    expect(files.selectedPaths).toEqual([]);
    expect(wrapper.get('[aria-label="fileOps.delete"]').attributes("disabled")).toBeDefined();
    await tree().trigger("keydown", { key: "Delete" });
    expect(m.run).not.toHaveBeenCalled();
  },
);

it.each(["file", "directory"] as const)(
  "clears a selected %s when a refresh replaces it with the other kind",
  async (kind) => {
    m.backend.fsReadDir.mockResolvedValue([
      entry("first", "directory"),
      entry("a.txt"),
      entry("b.txt", kind),
    ]);
    await files.refreshExpanded();
    files.select("b.txt");
    m.backend.fsReadDir.mockResolvedValue([
      entry("first", "directory"),
      entry("a.txt"),
      entry("b.txt", kind === "file" ? "directory" : "file"),
    ]);
    await files.refreshExpanded();
    await flushPromises();
    expect(files.selectedPaths).toEqual([]);
    expect(files.selectedPath).toBeNull();
    expect(row("b.txt").attributes("aria-selected")).toBe("false");
    await tree().trigger("keydown", { key: "Delete" });
    await tree().trigger("keydown", { key: "F2" });
    expect(m.run).not.toHaveBeenCalled();
    await row("a.txt").trigger("click", { shiftKey: true });
    expect(files.selectedPaths).toEqual(["a.txt"]);
  },
);

it("preserves surviving batch targets when the focused file becomes a directory", async () => {
  files.select("a.txt");
  files.select("b.txt", { toggle: true });
  m.backend.fsReadDir.mockResolvedValue([
    entry("first", "directory"),
    entry("a.txt"),
    entry("b.txt", "directory"),
  ]);
  await files.refreshExpanded();
  await flushPromises();
  expect(files.selectedPaths).toEqual(["a.txt"]);
  expect(files.selectedPath).toBe("a.txt");
  await tree().trigger("keydown", { key: "Delete" });
  expect(m.run).toHaveBeenCalledExactlyOnceWith("delete", ["a.txt"]);
});

it("does not keep a compact directory selection when its leaf becomes a file", async () => {
  await compactFixture();
  await row("src").trigger("click");
  await flushPromises();
  expect(files.selectedPaths).toEqual(["src/one"]);
  m.backend.fsReadDir.mockImplementation(async ({ dir }: { dir: string }) =>
    dir === ""
      ? [entry("src", "directory"), entry("tail.txt")]
      : dir === "src"
        ? [entry("src/one")]
        : [],
  );
  await files.refreshExpanded();
  await flushPromises();
  expect(files.selectedPaths).toEqual([]);
  expect(files.selectedPath).toBeNull();
  await tree().trigger("keydown", { key: "Delete" });
  expect(m.run).not.toHaveBeenCalled();
});

it("deletes the actual selection after Ctrl deselects the focused file", async () => {
  await deselectLast();
  await tree().trigger("keydown", { key: "Delete" });
  expect(m.run).toHaveBeenCalledExactlyOnceWith("delete", ["a.txt"]);
});

it("allows deleting a replacement only after it is explicitly selected again", async () => {
  files.select("b.txt");
  m.backend.fsReadDir.mockResolvedValue([
    entry("first", "directory"),
    entry("a.txt"),
    entry("b.txt", "directory"),
  ]);
  await files.refreshExpanded();
  await flushPromises();
  await row("b.txt").trigger("contextmenu", { clientX: 20, clientY: 20 });
  await flushPromises();
  command("fileOps.delete").click();
  await flushPromises();
  expect(m.run).toHaveBeenCalledExactlyOnceWith("delete", ["b.txt"]);
});


it("reopens the project disclosure and expands cached folders without probing unopened ones", async () => {
  const root = wrapper.get('button[aria-controls][title="C:/plain"]');
  expect(root.text()).toContain("plain");
  expect(root.attributes("aria-expanded")).toBe("true");
  await root.trigger("click");
  expect(root.attributes("aria-expanded")).toBe("false");
  expect(tree().isVisible()).toBe(false);
  m.backend.fsReadDir.mockResolvedValueOnce([entry("first/known.txt")]);
  await root.trigger("keydown", { key: "ArrowRight" });
  expect(tree().isVisible()).toBe(true);
  await row("first").get("button").trigger("click");
  await flushPromises();
  expect(wrapper.find('[data-path="first/known.txt"]').exists()).toBe(true);
  const calls = m.backend.fsReadDir.mock.calls.length;
  await wrapper.get('button[aria-label="fileTree.collapseLoaded"]').trigger("click");
  expect(wrapper.find('[data-path="first/known.txt"]').exists()).toBe(false);
  await wrapper.get('button[aria-label="fileTree.expandLoaded"]').trigger("click");
  expect(wrapper.find('[data-path="first/known.txt"]').exists()).toBe(true);
  expect(m.backend.fsReadDir).toHaveBeenCalledTimes(calls);
});

async function doubleClick(path: string, modifiers: Partial<MouseEventInit> = {}) {
  await row(path).trigger("click", { ...modifiers, detail: 1 });
  await row(path).trigger("click", { ...modifiers, detail: 2 });
  await row(path).trigger("dblclick", { ...modifiers, detail: 2 });
  await flushPromises();
}

it.each([{ ctrlKey: true }, { metaKey: true }])(
  "toggles exactly once and never opens the editor on a modified double-click (%j)",
  async (keys) => {
    await row("a.txt").trigger("click");
    await doubleClick("b.txt", keys);
    expect(files.selectedPaths).toEqual(["a.txt", "b.txt"]);
    expect(m.open).not.toHaveBeenCalled();
    await row("b.txt").trigger("contextmenu");
    await flushPromises();
    expect(files.selectedPaths).toEqual(["a.txt", "b.txt"]);
    command("commitTw.copyRelativePath").click();
    await flushPromises();
    expect(m.clipboard).toHaveBeenCalledExactlyOnceWith("a.txt\nb.txt");
    await doubleClick("b.txt", keys);
    expect(files.selectedPaths).toEqual(["a.txt"]);
    expect(m.open).not.toHaveBeenCalled();
  },
);

it.each([{ shiftKey: true }, { ctrlKey: true, shiftKey: true }])(
  "selects the range without opening the last file on double-click (%j)",
  async (keys) => {
    await row("a.txt").trigger("click");
    await doubleClick("b.txt", keys);
    expect(files.selectedPaths).toEqual(["a.txt", "b.txt"]);
    expect(m.open).not.toHaveBeenCalled();
  },
);

it("opens a file once on ordinary double-click, keeping the keyboard entry point", async () => {
  await doubleClick("b.txt");
  expect(files.selectedPaths).toEqual(["b.txt"]);
  expect(m.open).toHaveBeenCalledExactlyOnceWith("b.txt", { folderPath: "C:/plain" });
  await tree().trigger("keydown", { key: "Enter" });
  expect(m.open).toHaveBeenCalledTimes(2);
});

it("ignores non-primary and Alt double-clicks without opening files", async () => {
  await row("b.txt").trigger("dblclick", { altKey: true });
  await row("b.txt").trigger("dblclick", { button: 1 });
  await row("b.txt").trigger("dblclick", { button: 2 });
  expect(m.open).not.toHaveBeenCalled();
});

it.each(["arrow", "row", "project"])("toggles the %s once for a double-click", async (target) => {
  m.backend.fsReadDir.mockResolvedValue([entry("first/sub.txt")]);
  const control = () => target === "project"
    ? wrapper.get("button[aria-controls][aria-expanded]")
    : target === "arrow" ? row("first").get("button") : row("first");
  const state = () => (target === "project" ? control() : row("first")).attributes("aria-expanded");
  const original = state();
  expect(original).toBeDefined();
  for (const n of [1, 2]) {
    await control().trigger("click", { detail: 1 });
    await control().trigger("click", { detail: 2 });
    await control().trigger("dblclick", { detail: 2 });
    await flushPromises();
    expect(state()).toBe(n === 1 ? String(original !== "true") : original);
  }
  expect(m.open).not.toHaveBeenCalled();
});

it("uses visible order for sparse menus without rescanning offscreen rows on each click", async () => {
  m.backend.fsReadDir.mockResolvedValue(Array.from({ length: 1000 }, (_, i) => entry("row-" + i)));
  await files.refreshExpanded();
  await flushPromises();
  await row("row-1").trigger("click");
  const offscreen = files.rows[700]!;
  let reads = 0;
  Object.defineProperty(offscreen, "path", {
    configurable: true,
    get: () => { reads++; return "row-700"; },
  });
  await row("row-4").trigger("click");
  await row("row-2").trigger("click", { ctrlKey: true });
  await row("row-4").trigger("contextmenu");
  await flushPromises();
  command("commitTw.copyRelativePath").click();
  await flushPromises();
  expect(m.clipboard).toHaveBeenCalledExactlyOnceWith("row-2\nrow-4");
  expect(reads).toBe(0);
});

it("keeps the selection background under the pointer until a file is deselected", async () => {
  await row("a.txt").trigger("click");
  await row("b.txt").trigger("click", { ctrlKey: true });
  for (const name of ["a.txt", "b.txt"]) {
    expect(row(name).classes()).toContain("bg-selection");
    expect(row(name).classes()).not.toContain("hover:bg-hover-surface");
  }
  await row("b.txt").trigger("click", { ctrlKey: true });
  expect(row("b.txt").classes()).not.toContain("bg-selection");
  expect(row("b.txt").classes()).toContain("hover:bg-hover-surface");
  expect(row("a.txt").classes()).toContain("bg-selection");
});

it("reuses file rows across distant scroll windows without carrying selection or gestures", async () => {
  m.backend.fsReadDir.mockResolvedValue(Array.from({ length: 1000 }, (_, i) => entry("row-" + i)));
  await files.refreshExpanded();
  await flushPromises();
  const port = tree().get(".overflow-auto");
  const old = row("row-5");
  await old.trigger("click");
  const id = old.attributes("id");
  await old.trigger("pointerdown", { button: 0 });
  port.element.scrollTop = 240 * 24;
  await port.trigger("scroll");
  expect(old.element.isConnected).toBe(true);
  const path = old.attributes("data-path")!;
  expect(path).not.toBe("row-5");
  expect(old.attributes("id")).not.toBe(id);
  expect(old.attributes("aria-selected")).toBe("false");
  expect(old.classes()).not.toContain("bg-selection");

  const dataTransfer = { setData: vi.fn(), effectAllowed: "" };
  await old.trigger("dragstart", { dataTransfer });
  await old.trigger("pointerup", { button: 0 });
  await old.trigger("click", { detail: 1 });
  await old.trigger("contextmenu", { button: 2 });
  await flushPromises();
  expect(dataTransfer.setData).not.toHaveBeenCalled();
  expect(activeFileDrag.value).toBeNull();
  expect(files.selectedPaths).toEqual(["row-5"]);
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(m.open).not.toHaveBeenCalled();

  await old.trigger("pointerdown", { button: 0 });
  await old.trigger("dragstart", { dataTransfer });
  expect(activeFileDrag.value?.paths).toEqual([path]);
  await old.trigger("dragend");
  await old.trigger("pointerup", { button: 0 });
  expect(activeFileDrag.value).toBeNull();
  await doubleClick(path);
  expect(m.open).toHaveBeenCalledExactlyOnceWith(path, { folderPath: "C:/plain" });
  expect(files.selectedPaths).toEqual([path]);
  expect(tree().attributes("aria-activedescendant")).toBe(row(path).attributes("id"));
});
