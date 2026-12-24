import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick, reactive } from "vue";
import ChangesTree from "./ChangesTree.vue";
import { useChangesStore } from "@/stores/changesStore";
import type { FileChange } from "@/lib/backend";
import { wasContextHandled } from "@/lib/contextMenu";
import { endFileDrag, startFileDrag } from "@/features/file-tree/fileDrag";

const mocks = vi.hoisted(() => ({ workspace: {} as any, settings: {} as any }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => mocks.settings }));
vi.mock("@/lib/backend", () => ({ getBackend: () => ({}) }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

enableAutoUnmount(afterEach);
beforeEach(() => {
  setActivePinia(createPinia());
  mocks.workspace = reactive({ repoPath: "fixture" });
  mocks.settings = reactive({
    settings: { stagingMode: false, git: { changesListMode: "tree" } },
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  endFileDrag();
});

function change(path: string, kind: FileChange["kind"] = "modified"): FileChange {
  return {
    path,
    origPath: null,
    kind,
    indexStatus: kind === "untracked" ? "?" : "M",
    worktreeStatus: kind === "untracked" ? "?" : "M",
  };
}
function fixture(files = [change("src/nested/a.ts"), change("b.ts"), change("c.ts")]) {
  const store = useChangesStore();
  store.snapshot = {
    repoId: "fixture",
    version: 1,
    branch: { head: "main", upstream: null, ahead: null, behind: null, detached: false },
    files,
  };
  const wrapper = mount(ChangesTree, { attachTo: document.body });
  const tree = wrapper.get('[role="tree"]');
  const folder = (name: string, section = "changelist:default") =>
    wrapper.get(`[role="treeitem"][aria-label="${name}"][data-section="${section}"]`);
  return { wrapper, tree, folder, store };
}
it("maps File directory drags to changed descendants in the active repository", async () => {
  Object.assign(mocks.workspace, {
    folderPath: "C:/p",
    repoPath: "C:/p/repo",
    repoId: "fixture",
    navigationToken: () => 1,
    appliedOpenToken: () => 1,
  });
  const { wrapper, store } = fixture();
  const move = vi.spyOn(store, "moveToChangelist").mockResolvedValue(null);
  const drag = (navigation: number) => {
    const dataTransfer = new DataTransfer();
    startFileDrag(Object.assign(new DragEvent("dragstart"), { dataTransfer }), {
      folder: "C:/p", paths: ["repo/src", "other/a"], navigation, applied: 1,
    });
    return { dataTransfer };
  };
  const header = wrapper.get(
    '[role="treeitem"][data-section="changelist:default"][aria-level="1"]',
  );
  await header.trigger("drop", drag(1));
  expect(move).toHaveBeenCalledExactlyOnceWith(["src/nested/a.ts"], "default");
  await header.trigger("drop", drag(0));
  expect(move).toHaveBeenCalledTimes(1);
});

it.each([false, true])(
  "opens a nested directory menu while preserving checks, file selection and collapsed=%s",
  async (collapsed) => {
    const { wrapper, tree, folder, store } = fixture();
    store.selectedPaths = ["b.ts", "c.ts"];
    store.selectedSection = "changelist:default";
    store.checkedPaths = ["src/nested/a.ts", "b.ts"];
    await nextTick();
    if (collapsed) await folder("src/nested").get("button").trigger("click");
    const nested = folder("src/nested");
    const event = new MouseEvent("contextmenu", {
      clientX: 42,
      clientY: 80,
      bubbles: true,
      cancelable: true,
    });
    nested.element.dispatchEvent(event);
    await nextTick();
    expect(event.defaultPrevented).toBe(true);
    expect(wasContextHandled(event)).toBe(true);
    expect(wrapper.emitted("context")).toEqual([
      [
        {
          path: "src/nested",
          section: "changelist:default",
          x: 42,
          y: 80,
          header: false,
          directory: true,
        },
      ],
    ]);
    expect(nested.attributes("aria-expanded")).toBe(String(!collapsed));
    expect(tree.attributes("aria-activedescendant")).toBe(nested.attributes("id"));
    expect(document.activeElement).toBe(tree.element);
    expect(store.selectedPaths).toEqual(["b.ts", "c.ts"]);
    expect(store.selectedSection).toBe("changelist:default");
    expect(store.checkedPaths).toEqual(["src/nested/a.ts", "b.ts"]);
    expect(wrapper.emitted("openDiff")).toBeUndefined();
  },
);

it.each([{ key: "ContextMenu" }, { key: "F10", shiftKey: true }])(
  "opens a focused directory with $key",
  async (options) => {
    const { wrapper, tree, folder, store } = fixture();
    store.selectedPaths = ["b.ts", "c.ts"];
    store.selectedSection = "changelist:default";
    await tree.trigger("keydown", { key: "ArrowRight" });
    const src = folder("src/nested");
    vi.spyOn(src.element, "getBoundingClientRect").mockReturnValue({
      left: 50,
      bottom: 130,
    } as DOMRect);
    const event = new KeyboardEvent("keydown", { ...options, bubbles: true, cancelable: true });
    tree.element.dispatchEvent(event);
    await nextTick();
    expect(event.defaultPrevented).toBe(true);
    expect(wrapper.emitted("context")).toEqual([
      [
        {
          path: "src/nested",
          section: "changelist:default",
          x: 70,
          y: 130,
          header: false,
          directory: true,
        },
      ],
    ]);
    expect(src.attributes("aria-expanded")).toBe("true");
    expect(store.selectedPaths).toEqual(["b.ts", "c.ts"]);
    expect(wrapper.emitted("openDiff")).toBeUndefined();
  },
);

it.each(["tree", "flat"])(
  "treats an untracked directory leaf as a directory in %s mode",
  async (mode) => {
    mocks.settings.settings.git.changesListMode = mode;
    const { wrapper, tree, store } = fixture([change("new/cache/", "untracked")]);
    store.selectedPaths = ["old.ts"];
    store.selectedSection = "changelist:default";
    const leaf = wrapper.get('[data-path="new/cache/"]');
    await leaf.trigger("contextmenu", { clientX: 20, clientY: 40 });
    expect(wrapper.emitted("context")?.at(-1)).toEqual([
      {
        path: "new/cache/",
        section: "unversioned",
        x: 20,
        y: 40,
        header: false,
        directory: true,
      },
    ]);
    await tree.trigger("keydown", { key: "ContextMenu" });
    expect(wrapper.emitted("context")).toHaveLength(2);
    expect(wrapper.emitted("context")?.at(-1)?.[0]).toMatchObject({
      path: "new/cache/",
      section: "unversioned",
      header: false,
      directory: true,
    });
    expect(store.selectedPaths).toEqual(["old.ts"]);
    expect(store.selectedSection).toBe("changelist:default");
    expect(wrapper.emitted("openDiff")).toBeUndefined();
  },
);

it("identifies the correct staging section for a directory without replacing the selection", async () => {
  mocks.settings.settings.stagingMode = true;
  const { wrapper, folder, store } = fixture();
  store.selectedPaths = ["b.ts", "c.ts"];
  store.selectedSection = "staged";
  await folder("src/nested", "unstaged").trigger("contextmenu");
  expect(wrapper.emitted("context")?.[0]?.[0]).toMatchObject({
    path: "src/nested",
    section: "unstaged",
    header: false,
    directory: true,
  });
  expect(store.selectedPaths).toEqual(["b.ts", "c.ts"]);
  expect(store.selectedSection).toBe("staged");
});

it("ignores modified, composing and repeated context keys on directories", async () => {
  const { wrapper, tree } = fixture();
  await tree.trigger("keydown", { key: "ArrowRight" });
  const cases = [
    { key: "F10" },
    { key: "F10", shiftKey: true, ctrlKey: true },
    { key: "ContextMenu", shiftKey: true },
    ...["ctrlKey", "metaKey", "altKey", "isComposing", "repeat"].map((modifier) => ({
      key: "ContextMenu",
      [modifier]: true,
    })),
  ];
  for (const options of cases) {
    const event = new KeyboardEvent("keydown", { ...options, bubbles: true, cancelable: true });
    tree.element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  }
  expect(wrapper.emitted("context")).toBeUndefined();
  expect(wrapper.emitted("openDiff")).toBeUndefined();
});

it("only highlights a matching transfer and clears the highlight on cancellation", async () => {
  Object.assign(mocks.workspace, {
    folderPath: "C:/p", repoPath: "C:/p/repo", repoId: "fixture",
    navigationToken: () => 1, appliedOpenToken: () => 1,
  });
  const { wrapper, store } = fixture();
  const move = vi.spyOn(store, "moveToChangelist").mockResolvedValue(null);
  const header = wrapper.get('[data-section="changelist:default"][aria-level="1"]');
  const dataTransfer = new DataTransfer();
  startFileDrag(Object.assign(new DragEvent("dragstart"), { dataTransfer }), {
    folder: "C:/p", paths: ["repo/src"], navigation: 1, applied: 1,
  });
  const text = new DataTransfer();
  text.setData("text/plain", "repo/src");
  await header.trigger("dragover", { dataTransfer: text });
  expect(header.attributes("data-drop-target")).toBe("false");
  await header.trigger("drop", { dataTransfer: text });
  expect(move).not.toHaveBeenCalled();
  await header.trigger("dragover", { dataTransfer });
  expect(header.attributes("data-drop-target")).toBe("true");
  endFileDrag();
  await nextTick();
  expect(header.attributes("data-drop-target")).toBe("false");
});

function dragFixture(files: FileChange[], paths: string[]) {
  Object.assign(mocks.workspace, {
    folderPath: "C:/p",
    repoPath: "C:/p/repo",
    repoId: "fixture",
    navigationToken: () => 1,
    appliedOpenToken: () => 1,
  });
  const { wrapper, store } = fixture(files);
  const move = vi.spyOn(store, "moveToChangelist").mockResolvedValue(null);
  const header = () => wrapper.get('[data-section="changelist:default"][aria-level="1"]');
  function begin(selection: string[]) {
    const dataTransfer = new DataTransfer();
    startFileDrag(Object.assign(new DragEvent("dragstart"), { dataTransfer }), {
      folder: "C:/p", paths: selection, navigation: 1, applied: 1,
    });
    return { dataTransfer };
  }
  return { header, store, move, begin, gesture: begin(paths) };
}

it("matches exact paths and directory boundaries once in snapshot order", async () => {
  const { header, move, gesture } = dragFixture(
    [
      change("src-old/a"),
      change("src/b/nested.txt"),
      change("src/a.txt"),
      change("src/z.txt", "ignored"),
      change("src/conflict", "unmerged"),
      change("root.txt"),
      change("other.txt"),
      change("Src/other.txt"),
    ],
    ["repo/root.txt", "repo/src/a.txt", "other/other.txt", "repo/src", "repo/src/b"],
  );
  await header().trigger("drop", gesture);
  expect(move).toHaveBeenCalledExactlyOnceWith(["src/b/nested.txt", "src/a.txt", "root.txt"], "default");
});

it("does not scan every dragged path per change or repeat the match on hover and drop", async () => {
  const files = Array.from({ length: 500 }, (_, index) => change("entry-" + index));
  const paths = files.map((file) => file.path);
  const { header, move, gesture } = dragFixture(files, paths.map((path) => "repo/" + path));
  const tail = files.at(-1)!;
  const path = tail.path;
  let reads = 0;
  Object.defineProperty(tail, "path", { get: () => { reads++; return path; } });
  await header().trigger("dragover", gesture);
  expect(reads).toBeGreaterThan(0);
  expect(reads).toBeLessThan(5);
  const first = reads;
  for (let i = 0; i < 5; i++) await header().trigger("dragover", gesture);
  await header().trigger("drop", gesture);
  expect(reads).toBe(first);
  expect(move).toHaveBeenCalledExactlyOnceWith(paths, "default");
});

it("invalidates cached matches and the hover mark on a snapshot change before drop", async () => {
  const { header, move, store, gesture } = dragFixture([change("src/a.txt")], ["repo/src"]);
  await header().trigger("dragover", gesture);
  expect(header().attributes("data-drop-target")).toBe("true");
  store.snapshot = { ...store.snapshot!, files: [change("src/b.txt")] };
  await nextTick();
  expect(header().attributes("data-drop-target")).toBe("false");
  await header().trigger("drop", gesture);
  expect(move).toHaveBeenCalledExactlyOnceWith(["src/b.txt"], "default");
});

it("invalidates an empty match, a changed gesture and a different repository", async () => {
  const { header, move, store, begin, gesture } = dragFixture([change("b")], ["repo/a"]);
  await header().trigger("dragover", gesture);
  expect(header().attributes("data-drop-target")).toBe("false");
  store.snapshot = { ...store.snapshot!, files: [change("a"), change("b")] };
  await nextTick();
  await header().trigger("dragover", gesture);
  expect(header().attributes("data-drop-target")).toBe("true");
  const second = begin(["repo/b"]);
  await header().trigger("drop", second);
  expect(move).toHaveBeenCalledExactlyOnceWith(["b"], "default");
  const third = begin(["repo/a"]);
  await header().trigger("dragover", third);
  mocks.workspace.repoId = "other";
  await nextTick();
  expect(header().attributes("data-drop-target")).toBe("false");
  await header().trigger("drop", third);
  expect(move).toHaveBeenCalledTimes(1);
});
