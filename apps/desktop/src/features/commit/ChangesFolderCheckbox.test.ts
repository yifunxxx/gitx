import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick, reactive } from "vue";
import ChangesTree from "./ChangesTree.vue";
import { useChangesStore } from "@/stores/changesStore";
import type { FileChange } from "@/lib/backend";

const mocks = vi.hoisted(() => ({ workspace: {} as any, settings: {} as any }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => mocks.settings }));
vi.mock("@/lib/backend", () => ({ getBackend: () => ({}) }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string, count?: number) => key === "commitTw.pathCount" ? `${count} items` : key }) }));

enableAutoUnmount(afterEach);
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  mocks.workspace = reactive({ repoPath: "fixture" });
  mocks.settings = reactive({
    settings: { stagingMode: false, showIgnoredFiles: true, git: { changesListMode: "tree" } },
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

function change(path: string, kind: FileChange["kind"] = "modified"): FileChange {
  return {
    path,
    origPath: null,
    kind,
    indexStatus: kind === "untracked" ? "?" : kind === "ignored" ? "!" : "M",
    worktreeStatus: kind === "untracked" ? "?" : kind === "ignored" ? "!" : "M",
  };
}
function setFiles(files: FileChange[]) {
  useChangesStore().snapshot = {
    repoId: "fixture",
    version: 1,
    branch: { head: "main", upstream: null, ahead: null, behind: null, detached: false },
    files,
  };
}
function fixture(
  paths = ["src/a.ts", "src/nested/b.ts", "src/nested/c.ts", "src-other/d.ts", "z.txt"],
) {
  setFiles(paths.map((path) => change(path)));
  const wrapper = mount(ChangesTree, { attachTo: document.body });
  const folder = (name: string, section = "changelist:default") =>
    wrapper.get(`[role="treeitem"][aria-label="${name}"][data-section="${section}"]`);
  return { wrapper, folder, store: useChangesStore() };
}

it("checks all descendants without selecting a sibling prefix or changing file selection", async () => {
  const { wrapper, folder, store } = fixture();
  store.selectedPaths = ["z.txt"];
  store.selectedSection = "changelist:default";
  store.checkedPaths = ["z.txt"];
  await nextTick();
  const src = folder("src");
  expect(src.attributes("aria-checked")).toBe("false");
  await src.get("input").setValue(true);
  expect([...store.checkedPaths].sort()).toEqual([
    "src/a.ts",
    "src/nested/b.ts",
    "src/nested/c.ts",
    "z.txt",
  ]);
  expect(src.attributes("aria-checked")).toBe("true");
  expect(folder("nested").attributes("aria-checked")).toBe("true");
  expect(folder("src-other").attributes("aria-checked")).toBe("false");
  expect(src.attributes("aria-expanded")).toBe("true");
  expect(store.selectedPaths).toEqual(["z.txt"]);
  expect(wrapper.emitted("openDiff")).toBeUndefined();
  await src.get("input").setValue(false);
  expect(store.checkedPaths).toEqual(["z.txt"]);
});

it("shows nested mixed state and turns a partial directory into all selected", async () => {
  const { wrapper, folder, store } = fixture();
  store.checkedPaths = ["src/nested/b.ts"];
  await nextTick();
  for (const name of ["src", "nested"]) {
    expect(folder(name).attributes("aria-checked")).toBe("mixed");
    expect(folder(name).get<HTMLInputElement>("input").element.indeterminate).toBe(true);
  }
  await folder("nested").get("input").setValue(true);
  expect([...store.checkedPaths].sort()).toEqual(["src/nested/b.ts", "src/nested/c.ts"]);
  expect(folder("nested").attributes("aria-checked")).toBe("true");
  expect(folder("src").attributes("aria-checked")).toBe("mixed");
  await wrapper.get('[data-path="src/a.ts"]').get("input").setValue(true);
  expect(folder("src").attributes("aria-checked")).toBe("true");
});

it("checks collapsed descendants with Space and retains expansion after toggling", async () => {
  const { wrapper, folder, store } = fixture();
  await folder("src").get("button").trigger("click");
  expect(folder("src").attributes("aria-expanded")).toBe("false");
  expect(wrapper.find('[data-path="src/a.ts"]').exists()).toBe(false);
  await wrapper.get('[role="tree"]').trigger("keydown", { key: " " });
  expect([...store.checkedPaths].sort()).toEqual([
    "src/a.ts",
    "src/nested/b.ts",
    "src/nested/c.ts",
  ]);
  expect(folder("src").attributes("aria-checked")).toBe("true");
  expect(folder("src").attributes("aria-expanded")).toBe("false");
  await wrapper.get('[role="tree"]').trigger("keydown", { key: " " });
  expect(store.checkedPaths).toEqual([]);
});

it("keeps the same directory in different changelists isolated", async () => {
  const { folder, store } = fixture(["src/a.ts", "src/b.ts"]);
  store.changelists = {
    lists: [
      { id: "default", name: "Changes", comment: "", active: true },
      { id: "other", name: "Other", comment: "", active: false },
    ],
    assignments: [{ path: "src/b.ts", listId: "other" }],
  };
  await nextTick();
  await folder("src", "changelist:default").get("input").setValue(true);
  expect(store.checkedPaths).toEqual(["src/a.ts"]);
  expect(folder("src", "changelist:other").attributes("aria-checked")).toBe("false");
  await folder("src", "changelist:other").get("input").setValue(true);
  expect([...store.checkedPaths].sort()).toEqual(["src/a.ts", "src/b.ts"]);
});

it("updates a collapsed directory's state when background changes add or remove children", async () => {
  const { folder, store } = fixture(["src/a.ts"]);
  await folder("src").get("input").setValue(true);
  await folder("src").get("button").trigger("click");
  setFiles([change("src/a.ts"), change("src/new.ts")]);
  await nextTick();
  expect(folder("src").attributes("aria-checked")).toBe("mixed");
  await folder("src").get("input").setValue(true);
  expect([...store.checkedPaths].sort()).toEqual(["src/a.ts", "src/new.ts"]);
  setFiles([change("src/new.ts")]);
  await nextTick();
  expect(folder("src").attributes("aria-checked")).toBe("true");
});

it("includes unversioned directory leaves and preserves the ignored and staging rules", async () => {
  const { wrapper, folder, store } = fixture();
  setFiles([
    change("new/a.txt", "untracked"),
    change("new/cache/", "untracked"),
    change("ignored/a.txt", "ignored"),
  ]);
  await nextTick();
  await folder("new", "unversioned").get("input").setValue(true);
  expect([...store.checkedPaths].sort()).toEqual(["new/a.txt", "new/cache/"]);
  expect(folder("ignored", "ignored").find("input").exists()).toBe(false);
  expect(folder("ignored", "ignored").attributes("aria-checked")).toBeUndefined();
  mocks.settings.settings.stagingMode = true;
  await nextTick();
  expect(wrapper.findAll('input[type="checkbox"]')).toHaveLength(0);
});

it("does not scan offscreen descendants while scrolling checked directories", async () => {
  const { wrapper, store } = fixture(
    Array.from({ length: 2000 }, (_, i) => `src/f${String(i).padStart(4, "0")}.txt`),
  );
  const tail = store.snapshot!.files.at(-1)!;
  const path = tail.path;
  let reads = 0;
  Object.defineProperty(tail, "path", {
    get() {
      reads++;
      return path;
    },
  });
  store.checkedPaths = [path];
  await nextTick();
  expect(wrapper.get('[role="treeitem"][aria-label="src"]').attributes("aria-checked")).toBe(
    "mixed",
  );
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  const port = wrapper.get(".overflow-auto").element;
  reads = 0;
  for (let i = 1; i <= 8; i++) {
    port.scrollTop = i * 22;
    port.dispatchEvent(new Event("scroll"));
    frames.splice(0).forEach((callback) => callback(0));
    await nextTick();
  }
  expect(reads).toBe(0);
  expect(wrapper.findAll('[role="treeitem"]').length).toBeLessThan(65);
});

it("separates same-name file and folder checks, focus, context and range selection", async () => {
  const { wrapper, store } = fixture(["src/replacement", "src/replacement/new.txt", "z.txt"]);
  const tree = wrapper.get('[role="tree"]');
  const dir = () => wrapper.get('[role="treeitem"][aria-label="replacement"][aria-expanded]');
  const old = () => wrapper.get('[data-path="src/replacement"]');
  const child = () => wrapper.get('[data-path="src/replacement/new.txt"]');
  const ids = wrapper.findAll('[role="treeitem"]').map((row) => row.attributes("id"));
  expect(new Set(ids).size).toBe(ids.length);
  expect(old().attributes("data-path")).toBe("src/replacement");
  await dir().get("input").setValue(true);
  expect(store.checkedPaths).toEqual(["src/replacement/new.txt"]);
  expect(old().attributes("aria-checked")).toBe("false");
  await old().get("input").setValue(true);
  expect(new Set(store.checkedPaths)).toEqual(
    new Set(["src/replacement", "src/replacement/new.txt"]),
  );
  await dir().get("input").setValue(false);
  expect(store.checkedPaths).toEqual(["src/replacement"]);
  await child().trigger("click");
  await old().trigger("click", { shiftKey: true });
  expect(new Set(store.selectedPaths)).toEqual(
    new Set(["src/replacement/new.txt", "src/replacement"]),
  );
  await dir().get("button").trigger("click");
  expect(wrapper.find('[data-path="src/replacement/new.txt"]').exists()).toBe(false);
  await old().trigger("click");
  expect(tree.attributes("aria-activedescendant")).toBe(old().attributes("id"));
  await tree.trigger("keydown", { key: "F10", shiftKey: true });
  expect(wrapper.emitted("context")?.at(-1)).toMatchObject([
    { path: "src/replacement", header: false },
  ]);
  expect(wrapper.emitted("context")?.at(-1)?.[0]).not.toHaveProperty("directory");
  await tree.trigger("keydown", { key: "ArrowUp" });
  expect(tree.attributes("aria-activedescendant")).toBe(dir().attributes("id"));
  await tree.trigger("keydown", { key: "F10", shiftKey: true });
  expect(wrapper.emitted("context")?.at(-1)).toMatchObject([
    { path: "src/replacement", directory: true },
  ]);
  await tree.trigger("keydown", { key: "ArrowRight" });
  await tree.trigger("keydown", { key: "ArrowRight" });
  expect(store.selectedPaths).toEqual(["src/replacement/new.txt"]);
  await tree.trigger("keydown", { key: "ArrowDown" });
  expect(store.selectedPaths).toEqual(["src/replacement"]);
  expect(wrapper.emitted("openDiff")).toBeUndefined();
  expect(wrapper.emitted("followPreview")?.at(-1)).toEqual(["src/replacement", "changelist:default"]);
  mocks.settings.settings.git.changesListMode = "flat";
  await nextTick();
  expect(old().attributes("aria-checked")).toBe("true");
  expect(old().attributes("aria-selected")).toBe("true");
  mocks.settings.settings.git.changesListMode = "tree";
  await nextTick();
  expect(old().attributes("aria-selected")).toBe("true");
});

it("isolates folder and header checks for the same partial file shown in two lists", async () => {
  const { folder, store } = fixture(["src/a.ts"]);
  store.changelists = {
    lists: [
      { id: "default", name: "Changes", comment: "", active: true },
      { id: "other", name: "Other", comment: "", active: false },
    ],
    assignments: [],
    partialFiles: [
      {
        path: "src/a.ts",
        contentToken: "reviewed",
        previewHunks: [],
        problem: null,
        hunks: ["default", "other"].map((listId, index) => ({
          index,
          listId,
          anchor: {
            before: [],
            after: [],
            changeHash: String(index),
            oldStart: index,
            oldLines: 1,
            newStart: index,
            newLines: 1,
          },
        })),
      },
    ],
    warnings: [],
  };
  await nextTick();
  await folder("src", "changelist:other").get("input").setValue(true);
  expect(folder("src", "changelist:default").attributes("aria-checked")).toBe("false");
  expect(store.checkStateForSection("changelist:other")).toBe("all");
  store.toggleCheckSection("changelist:default");
  await nextTick();
  await folder("src", "changelist:other").get("input").setValue(false);
  expect(store.checkedCommitSelection()).toEqual([
    { path: "src/a.ts", listIds: ["default"], expectedToken: "reviewed" },
  ]);
});


it("compacts single-child folders, counts paths and keeps checks when collapsing all", async () => {
  const prefix = "src/server/resources";
  const { wrapper, folder, store } = fixture([`${prefix}/a.ts`, `${prefix}/b.ts`, "src-other/d.ts"]);
  const group = folder(prefix);
  expect(group.attributes("aria-level")).toBe("2");
  expect(group.text()).toContain("2 items");
  store.checkedPaths = [`${prefix}/a.ts`];
  await nextTick();
  expect(group.attributes("aria-checked")).toBe("mixed");
  await group.get("input").setValue(true);
  expect(store.checkedPaths).toEqual([`${prefix}/a.ts`, `${prefix}/b.ts`]);
  wrapper.vm.collapseAll();
  await nextTick();
  expect(wrapper.find('[data-path="src/server/resources/b.ts"]').exists()).toBe(false);
  wrapper.vm.expandAll();
  await nextTick();
  expect(folder(prefix).attributes("aria-checked")).toBe("true");
  expect(wrapper.get('[data-path="src/server/resources/b.ts"]').attributes("aria-level")).toBe("3");
});


it("moves unversioned files into the active list without losing checked paths or their status", async () => {
  const { wrapper, store } = fixture(["tracked.txt"]);
  setFiles([change("tracked.txt"), change("new.txt", "untracked")]);
  await nextTick();
  await wrapper.get('[data-path="new.txt"]').get("input").setValue(true);
  store.select("new.txt", "unversioned");
  expect(wrapper.get('[data-path="new.txt"]').attributes("data-section")).toBe("unversioned");
  const before = store.checkedCommitSelection();
  store.toggleShowUnversionedSeparately();
  await nextTick();
  expect(wrapper.find('[data-section="unversioned"]').exists()).toBe(false);
  expect(wrapper.get('[data-path="new.txt"]').attributes("data-section")).toBe("changelist:default");
  expect(wrapper.get('[data-path="new.txt"]').attributes("aria-selected")).toBe("true");
  expect(store.checkedCommitSelection()).toEqual(before);
  expect(store.unversioned[0]?.kind).toBe("untracked");
  expect(wrapper.get('[aria-label="Changes (2)"]').attributes("aria-checked")).toBe("mixed");
  await wrapper.get('[aria-label="Changes (2)"]').get("input").setValue(true);
  expect([...store.checkedPaths].sort()).toEqual(["new.txt", "tracked.txt"]);
});

it("places unversioned files in Unstaged by default without treating them as tracked", async () => {
  mocks.settings.settings.stagingMode = true;
  const { wrapper, store } = fixture([]);
  setFiles([change("new.txt", "untracked")]);
  await nextTick();
  expect(wrapper.get('[data-path="new.txt"]').attributes("data-section")).toBe("unstaged");
  expect(wrapper.find('[data-section="staged"]').exists()).toBe(false);
  expect(store.unstaged).toEqual([]);
  expect(store.pathsForSection("unstaged")).toEqual(["new.txt"]);
  store.toggleShowUnversionedSeparately();
  await nextTick();
  expect(wrapper.get('[data-path="new.txt"]').attributes("data-section")).toBe("unversioned");
  expect(wrapper.find('[data-section="unstaged"]').exists()).toBe(false);
  expect(localStorage.getItem("gitx.commit.showUnversionedSeparately.staging")).toBe("true");
  expect(localStorage.getItem("gitx.commit.showUnversionedSeparately")).toBeNull();
});

it("previews Amend history in the same tree without selecting or checking the live file of the same name", async () => {
  const { wrapper, store } = fixture(["src/a.ts", "z.txt"]);
  store.selectedPaths = ["z.txt"];
  store.selectedSection = "changelist:default";
  store.checkedPaths = ["z.txt"];
  const historic = { ...change("src/a.ts", "renamed"), origPath: "src/old.ts" };
  await wrapper.setProps({ amendTree: { state: "ready", subject: "Original commit",
    sha: "1234567890ab", parent: "abc", files: [historic] } });
  const header = wrapper.get('[data-section="amend"][aria-level="1"]');
  expect(header.text()).toContain("Original commit");
  expect(header.text()).toContain("12345678");
  const historical = wrapper.get('[data-path="src/a.ts"][data-section="amend"]');
  expect(historical.find("input").exists()).toBe(false);
  expect(historical.attributes("aria-label")).toBe("old.ts → a.ts");
  await historical.trigger("click");
  await wrapper.get('[role="tree"]').trigger("keydown", { key: " " });
  await wrapper.get('[role="tree"]').trigger("keydown", { key: "Enter" });
  expect(store.selectedPaths).toEqual(["z.txt"]);
  expect(store.checkedPaths).toEqual(["z.txt"]);
  expect(wrapper.emitted("openAmendDiff")).toEqual([["src/a.ts"]]);
  expect(wrapper.emitted("openDiff")).toBeUndefined();
  expect(wrapper.emitted("followPreview")).toBeUndefined();
  await wrapper.setProps({ amendTree: null });
  expect(wrapper.find('[data-section="amend"]').exists()).toBe(false);
});

it("groups the two sides without changing the commit mode or losing a reviewed checklist", async () => {
  const { wrapper, store } = fixture(["src/a.ts", "src/b.ts"]);
  setFiles([
    change("src/a.ts"),
    { ...change("src/b.ts"), indexStatus: "." },
    change("new.txt", "untracked"),
    change("conflict.txt", "unmerged"),
  ]);
  store.changelists = {
    lists: [{ id: "default", name: "Changes", comment: "", active: true }],
    assignments: [],
    partialFiles: [{ path: "src/a.ts", contentToken: "reviewed", previewHunks: [], problem: null, hunks: [] }],
  };
  store.select("src/a.ts", "changelist:default");
  store.setChecked(["src/a.ts"], "changelist:default");
  const initial = store.checkedCommitSelection();
  expect(store.showStagingGroups).toBe(false);
  store.toggleGroupByStaging();
  await nextTick();
  const row = (section: string, path: string) => wrapper.get(`[data-section="${section}"][data-path="${path}"]`);
  expect(store.stagingMode).toBe(false);
  expect(store.selectedSection).toBe("unstaged");
  expect(store.checkedCommitSelection()).toEqual(initial);
  for (const section of ["staged", "unstaged"]) {
    expect(row(section, "src/a.ts").attributes("aria-checked")).toBe("true");
    await row(section, "src/a.ts").trigger("dblclick");
  }
  expect(wrapper.emitted("openDiff")).toEqual([["src/a.ts", "staged"], ["src/a.ts", "unstaged"]]);
  expect(row("conflicts", "conflict.txt").find("input").exists()).toBe(false);
  expect(row("unversioned", "new.txt").element).toBeTruthy();
  store.toggleShowUnversionedSeparately();
  await nextTick();
  expect(row("unstaged", "new.txt").element).toBeTruthy();
  store.toggleCheckSection("unstaged");
  expect(store.checkedCommitSelection().find(({ path }) => path === "src/a.ts")).toEqual(initial[0]);
  await row("staged", "src/a.ts").get("input").setValue(false);
  expect(row("unstaged", "src/a.ts").attributes("aria-checked")).toBe("false");
  expect(localStorage.getItem("gitx.commit.groupByStaging")).toBe("true");
  store.toggleGroupByStaging();
  await nextTick();
  expect(store.selectedSection).toBe("changelist:default");
  expect(store.changelists?.partialFiles?.[0]?.contentToken).toBe("reviewed");
  expect(row("changelist:default", "src/a.ts").element).toBeTruthy();
});

it("restores staging grouping on startup independently of whether the staging area is enabled", () => {
  localStorage.setItem("gitx.commit.groupByStaging", "true");
  const store = useChangesStore();
  expect(store.stagingMode).toBe(false);
  expect(store.showStagingGroups).toBe(true);
  mocks.settings.settings.stagingMode = true;
  store.toggleGroupByStaging();
  expect(store.groupByStaging).toBe(true);
  expect(store.showStagingGroups).toBe(true);
});

it.each(["tree", "flat"] as const)("keeps %s checkbox double-clicks out of row actions", async (mode) => {
  mocks.settings.settings.git.changesListMode = mode;
  const { wrapper, store } = fixture(["a.txt", "b.txt"]);
  store.selectedPaths = ["a.txt"];
  store.checkedPaths = [];
  const target = wrapper.get('[data-path="b.txt"] input');
  await target.trigger("click", { detail: 1 });
  expect(store.checkedPaths).toEqual(["b.txt"]);
  await target.trigger("click", { detail: 2 });
  await target.trigger("dblclick", { detail: 2 });
  expect(store.checkedPaths).toEqual([]);
  expect(store.selectedPaths).toEqual(["a.txt"]);
  expect(wrapper.emitted("openDiff")).toBeUndefined();
  expect(wrapper.emitted("followPreview")).toBeUndefined();
});

it.each(["row", "arrow", "section"])("changes expansion only once on %s double-click", async (part) => {
  const { wrapper, folder } = fixture();
  const item = () => part === "section" ? wrapper.get('[role="treeitem"][aria-level="1"]') : folder("src");
  const control = () => part === "arrow" ? item().get("button") : item();
  for (const expanded of ["false", "true"]) {
    await control().trigger("click", { detail: 1 });
    await control().trigger("click", { detail: 2 });
    await control().trigger("dblclick", { detail: 2 });
    expect(item().attributes("aria-expanded")).toBe(expanded);
  }
  expect(wrapper.emitted("openDiff")).toBeUndefined();
});

it.each([{ ctrlKey: true }, { metaKey: true }])("does not undo a modified file selection on the second click (%j)", async (keys) => {
  const { wrapper, store } = fixture(["a.txt", "b.txt"]);
  await wrapper.get('[data-path="a.txt"]').trigger("click");
  const row = wrapper.get('[data-path="b.txt"]');
  for (const expected of [["a.txt", "b.txt"], ["a.txt"]]) {
    await row.trigger("click", { detail: 1, ...keys });
    await row.trigger("click", { detail: 2, ...keys });
    await row.trigger("dblclick", { detail: 2, ...keys });
    expect(store.selectedPaths).toEqual(expected);
  }
  expect(wrapper.emitted("openDiff")).toBeUndefined();
});

it("follows the selection once before opening the double-clicked diff once", async () => {
  const { wrapper } = fixture(["a.txt"]);
  const row = wrapper.get('[data-path="a.txt"]');
  await row.trigger("click", { detail: 1 });
  await row.trigger("click", { detail: 2 });
  await row.trigger("dblclick", { detail: 2 });
  const action = [["a.txt", "changelist:default"]];
  expect(wrapper.emitted("followPreview")).toEqual(action);
  expect(wrapper.emitted("openDiff")).toEqual(action);
});

it.each([1, 2])("ignores a double-click from mouse button %i", async (button) => {
  const { wrapper } = fixture(["a.txt"]);
  await wrapper.get('[data-path="a.txt"]').trigger("dblclick", { button });
  expect(wrapper.emitted("openDiff")).toBeUndefined();
});
