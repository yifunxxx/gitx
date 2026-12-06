import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import PathTreeList from "./PathTreeList.vue";

vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

it.each(["click", "double-click", "Enter", "Space", "disclosure"])(
  "keeps a folder collapsed when reopening its bang-prefixed sibling with %s",
  async (input) => {
    const wrapper = mount(PathTreeList, {
      props: { files: [{ path: "a/plain.txt" }, { path: "!a/bang.txt" }, { path: "!!a/two.txt" }] },
    });
    const folder = (name: string) =>
      wrapper.findAll('[role="treeitem"]').find((r) => r.text() === name)!;
    const toggle = async (name: string) => {
      const row = folder(name);
      if (input === "disclosure") await row.get("button").trigger("click");
      else if (input === "Enter" || input === "Space")
        await row.trigger("keydown", { key: input === "Enter" ? "Enter" : " " });
      else {
        await row.trigger("click", { detail: 1 });
        if (input === "double-click") {
          await row.trigger("click", { detail: 2 });
          await row.trigger("dblclick");
        }
      }
    };
    const shown = () =>
      wrapper
        .findAll("[data-path-tree-file]")
        .map((r) => r.attributes("data-path-tree-file"))
        .sort();
    await toggle("a");
    expect(shown()).toEqual(["!!a/two.txt", "!a/bang.txt"]);
    await toggle("!a");
    expect(shown()).toEqual(["!!a/two.txt"]);
    await toggle("!a");
    expect(shown()).toEqual(["!!a/two.txt", "!a/bang.txt"]);
    expect(folder("a").get("button").attributes("aria-expanded")).toBe("false");
    expect(wrapper.emitted("select")).toBeUndefined();
    expect(wrapper.emitted("open")).toBeUndefined();
  },
);

it("keeps ordinary sibling folding independent", async () => {
  const wrapper = mount(PathTreeList, {
    props: { files: [{ path: "a/first.txt" }, { path: "b/second.txt" }] },
  });
  const folder = (name: string) =>
    wrapper.findAll('[role="treeitem"]').find((r) => r.text() === name)!;
  await folder("a").trigger("click");
  await folder("b").trigger("click");
  await folder("b").trigger("click");
  expect(wrapper.text()).not.toContain("first.txt");
  expect(wrapper.text()).toContain("second.txt");
});

it.each(["tree", "flat"] as const)(
  "preserves independent overrides across file replacement and %s mode",
  async (mode) => {
    const files = [{ path: "a/plain.txt" }, { path: "!a/bang.txt" }, { path: "!!a/two.txt" }];
    const wrapper = mount(PathTreeList, { props: { files } });
    const folder = (name: string) =>
      wrapper.findAll('[role="treeitem"]').find((r) => r.text() === name)!;
    await folder("a").trigger("click");
    await folder("!a").trigger("click");
    await wrapper.setProps({ mode, files: files.map((f) => ({ ...f })) });
    if (mode === "flat") expect(wrapper.findAll("[data-path-tree-file]")).toHaveLength(3);
    await wrapper.setProps({ mode: "tree" });
    expect(
      wrapper.findAll("[data-path-tree-file]").map((r) => r.attributes("data-path-tree-file")),
    ).toEqual(["!!a/two.txt"]);
    await folder("!a").trigger("click");
    const file = wrapper.get('[data-path-tree-file="!a/bang.txt"]');
    await file.trigger("click");
    await file.trigger("dblclick");
    await file.trigger("contextmenu");
    expect(wrapper.emitted("select")?.at(-1)).toMatchObject([{ path: "!a/bang.txt" }]);
    expect(wrapper.emitted("open")?.at(-1)).toMatchObject([{ path: "!a/bang.txt" }]);
    expect(wrapper.emitted("context")?.at(-1)).toMatchObject([{ file: { path: "!a/bang.txt" } }]);
    expect(folder("a").get("button").attributes("aria-expanded")).toBe("false");
  },
);

it("keeps nested overrides when closing and reopening the parent", async () => {
  const wrapper = mount(PathTreeList, {
    props: { files: [{ path: "a/child/first.txt" }, { path: "!a/child/second.txt" }] },
  });
  const folder = (name: string) =>
    wrapper.findAll('[role="treeitem"]').find((r) => r.text() === name)!;
  // The parent path must participate in identity even when labels are equal.
  const rows = wrapper.findAll('[role="treeitem"]');
  const firstChild = rows.find((r) => r.text() === "child")!;
  await firstChild.trigger("click");
  expect(wrapper.text()).not.toContain("second.txt");
  await folder("!a").trigger("click");
  await folder("a").trigger("click");
  await folder("!a").trigger("click");
  expect(wrapper.text()).not.toContain("first.txt");
  expect(wrapper.text()).not.toContain("second.txt");
  await folder("child").trigger("keydown", { key: "Enter" });
  expect(wrapper.text()).toContain("second.txt");
  expect(wrapper.text()).not.toContain("first.txt");
});
