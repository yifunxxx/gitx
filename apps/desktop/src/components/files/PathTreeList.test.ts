import { afterEach, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import PathTreeList from "./PathTreeList.vue";
import VirtualList from "@/components/common/VirtualList.vue";

vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
afterEach(() => vi.unstubAllGlobals());

it("emits a context target without ordinary selection or opening", async () => {
  const wrapper = mount(PathTreeList, {
    props: { files: [{ path: "new.txt", origPath: "old.txt" }] },
  });
  try {
    await wrapper.get('[role="treeitem"]').trigger("contextmenu", { clientX: 17, clientY: 23 });
    expect(wrapper.emitted("select")).toBeUndefined();
    expect(wrapper.emitted("open")).toBeUndefined();
    expect(wrapper.emitted("context")).toMatchObject([
      [{ file: { path: "new.txt", origPath: "old.txt" }, x: 17, y: 23 }],
    ]);
  } finally {
    wrapper.unmount();
  }
});

it.each([
  { key: "ContextMenu", isComposing: true },
  { key: "ContextMenu", keyCode: 229 },
  { key: "ContextMenu", repeat: true },
  { key: "ContextMenu", ctrlKey: true },
  { key: "ContextMenu", metaKey: true },
  { key: "F10" },
  { key: "F10", shiftKey: true, altKey: true },
])("isolates keyboard menu input %j", async (input) => {
  const wrapper = mount(PathTreeList, { props: { files: [{ path: "file.txt" }] } });
  try {
    await wrapper.get('[role="treeitem"]').trigger("keydown", input);
    expect(wrapper.emitted("context")).toBeUndefined();
    expect(wrapper.emitted("open")).toBeUndefined();
  } finally {
    wrapper.unmount();
  }
});

it("toggles a directory once per double-click and supports Enter/Space without opening a file", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const wrapper = mount(PathTreeList, { props: { files: [{ path: "src/example.ts" }] } });
  const folder = wrapper.findAll('[role="treeitem"]')[0]!;
  expect(wrapper.text()).toContain("example.ts");
  await folder.trigger("click", { detail: 1 });
  await folder.trigger("click", { detail: 2 });
  await folder.trigger("dblclick");
  expect(wrapper.text()).not.toContain("example.ts");
  await folder.trigger("keydown", { key: "Enter" });
  expect(wrapper.text()).toContain("example.ts");
  await folder.trigger("keydown", { key: " " });
  expect(wrapper.text()).not.toContain("example.ts");
  // Native button key handling must not also activate its parent row.
  await folder.get("button").trigger("keydown", { key: "Enter" });
  expect(wrapper.text()).not.toContain("example.ts");
  await folder.get("button").trigger("click");
  const file = wrapper.findAll('[role="treeitem"]')[1]!;
  await file.trigger("keydown", { key: " " });
  expect(wrapper.emitted("select")).toMatchObject([[{ path: "src/example.ts" }]]);
  expect(wrapper.emitted("open")).toBeUndefined();
  await file.trigger("keydown", { key: "Enter" });
  expect(wrapper.emitted("open")).toMatchObject([[{ path: "src/example.ts" }]]);
  wrapper.unmount();
});

it("exposes full paths on hover for ordinary files and nested folders", async () => {
  const path = "src/nested/file.ts";
  const wrapper = mount(PathTreeList, { props: { files: [{ path }] } });
  try {
    const title = (key: string) => wrapper.get(`[data-path-tree-key="${key}"] .truncate`).attributes("title");
    expect(title("folder:src/nested")).toBe("src/nested");
    expect(title(`file:${path}`)).toBe(path);
    await wrapper.setProps({ mode: "flat" });
    expect(title(`file:${path}`)).toBe(path);
  } finally {
    wrapper.unmount();
  }
});

it("renders flat full paths without folder rows", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const wrapper = mount(PathTreeList, {
    props: {
      mode: "flat",
      files: [{ path: "src/example.ts" }, { path: "README.md" }],
    },
  });
  const labels = wrapper.findAll('[role="treeitem"]').map((row) => row.text());
  expect(labels).toEqual(["README.md", "src/example.ts"]);
  expect(wrapper.find("button").exists()).toBe(false);
  wrapper.unmount();
});

it("keeps replacement files selectable and openable when their same-name folder is collapsed", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const oldFile = { path: "replacement", status: "D" };
  const child = { path: "replacement/new.txt", status: "A" };
  const wrapper = mount(PathTreeList, { props: { files: [oldFile, child] } });
  try {
    const virtual = wrapper.findComponent(VirtualList).props() as {
      items: unknown[];
      getKey: (row: unknown) => string;
    };
    const keys = virtual.items.map(virtual.getKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(wrapper.findAll('[role="treeitem"]')).toHaveLength(3);
    await wrapper.get("button").trigger("click");
    const rows = wrapper.findAll('[role="treeitem"]');
    expect(rows).toHaveLength(2);
    const file = rows[1]!;
    await file.trigger("click");
    await file.trigger("dblclick");
    await file.trigger("contextmenu", { clientX: 17, clientY: 23 });
    expect(wrapper.emitted("select")?.at(-1)).toMatchObject([oldFile]);
    expect(wrapper.emitted("open")?.at(-1)).toMatchObject([oldFile]);
    expect(wrapper.emitted("context")?.at(-1)).toMatchObject([{ file: oldFile, x: 17, y: 23 }]);
    await file.trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("open")).toHaveLength(2);
    await wrapper.setProps({ mode: "flat" });
    expect(wrapper.findAll('[role="treeitem"]').map((row) => row.text())).toEqual([
      "replacement",
      "replacement/new.txt",
    ]);
    await wrapper.setProps({ mode: "tree", files: [child, { ...oldFile }] });
    expect(wrapper.findAll('[role="treeitem"]')).toHaveLength(2);
    await wrapper.get("button").trigger("click");
    await wrapper.findAll('[role="treeitem"]')[1]!.trigger("dblclick");
    expect(wrapper.emitted("open")?.at(-1)).toMatchObject([child]);
  } finally {
    wrapper.unmount();
  }
});

it.each(["tree", "flat"] as const)("identifies both paths of a move in %s mode", async (mode) => {
  const move = { path: "new/settings.json", origPath: "old/settings.json" };
  const rename = { path: "dir/new.txt", origPath: "dir/old.txt" };
  const wrapper = mount(PathTreeList, { props: { mode, files: [move, rename] } });
  try {
    const row = wrapper.get('[data-path-tree-file="new/settings.json"]');
    const paths = "old/settings.json → new/settings.json";
    expect(row.text()).toBe(paths);
    expect(row.attributes("aria-label")).toBe(paths);
    expect(row.get("[title]").attributes("title")).toBe(paths);
    await row.trigger("dblclick");
    expect(wrapper.emitted("open")?.at(-1)).toMatchObject([move]);
    const sameDir = wrapper.get('[data-path-tree-file="dir/new.txt"]');
    expect(sameDir.text()).toBe(mode === "tree" ? "old.txt → new.txt" : "dir/old.txt → dir/new.txt");
    expect(sameDir.get("[title]").attributes("title")).toBe("dir/old.txt → dir/new.txt");
  } finally {
    wrapper.unmount();
  }
});

it("shows compact folder counts and keeps basename, parent and rename origin distinct in Log", async () => {
  const files = [{ path: "src/nested/current.ts", origPath: "old/place.ts" }];
  const wrapper = mount(PathTreeList, { props: { files, vcsStyle: true } });
  try {
    const folder = wrapper.get('[data-path-tree-key="folder:src/nested"]');
    expect(folder.text()).toContain("src/nested");
    expect(folder.text()).toContain("commitTw.pathCount");
    await wrapper.setProps({ mode: "flat" });
    const row = wrapper.get('[data-path-tree-file="src/nested/current.ts"]');
    expect(row.get('.text-foreground').text()).toBe("current.ts");
    expect(row.text()).toContain("src/nested");
    expect(row.text()).toContain("pathTree.renameFrom");
    await row.trigger("dblclick");
    expect(wrapper.emitted("open")).toEqual([[files[0]]]);
  } finally {
    wrapper.unmount();
  }
});
