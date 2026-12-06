import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { nextTick, reactive } from "vue";
import PathTreeList from "./PathTreeList.vue";
import VirtualList from "@/components/common/VirtualList.vue";

vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
enableAutoUnmount(afterEach);
let resizeCallbacks: (() => void)[] = [];
beforeEach(() => {
  resizeCallbacks = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resizeCallbacks.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

const small = [{ path: "a/inner/deep.txt" }, { path: "a/plain.txt" }, { path: "z.txt" }];
function setup(files: { path: string; status?: string }[] = small, mode: "tree" | "flat" = "tree") {
  const wrapper = mount(PathTreeList, {
    attachTo: document.body,
    props: { files: reactive(files.slice()), mode },
  });
  const virtual = wrapper.findComponent(VirtualList);
  const viewport = (virtual.vm as unknown as { el: HTMLElement }).el;
  const port = (
    wrapper.find('[role="tree"]').exists() ? wrapper.get('[role="tree"]').element : viewport
  ) as HTMLElement;
  Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 88 });
  const active = () =>
    port.ownerDocument.getElementById(port.getAttribute("aria-activedescendant") ?? "");
  const key = async (key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    port.dispatchEvent(event);
    await nextTick();
    await nextTick();
    return event;
  };
  return { wrapper, port, viewport, active, key };
}

it("offers one tab entry for the whole virtual file tree", async () => {
  const { wrapper, port, active } = setup();
  const stops = wrapper
    .findAll("[tabindex],button")
    .filter((el) => (el.element as HTMLElement).tabIndex >= 0);
  expect(stops).toHaveLength(1);
  expect(stops[0]!.element).toBe(port);
  port.focus();
  await nextTick();
  expect(active()?.textContent?.trim()).toBe("a");
});

it("moves focus with arrows without opening or selecting files", async () => {
  const { wrapper, port, active, key } = setup();
  port.focus();
  await key("ArrowDown");
  await key("ArrowDown");
  expect(active()?.getAttribute("data-path-tree-file")).toBe("a/inner/deep.txt");
  expect(wrapper.emitted("select")).toBeUndefined();
  expect(wrapper.emitted("open")).toBeUndefined();
  expect(document.activeElement).toBe(port);
});

it("closes, opens and enters folders with left and right arrows", async () => {
  const { wrapper, port, active, key } = setup();
  port.focus();
  await key("ArrowLeft");
  expect(wrapper.find('[data-path-tree-file="a/plain.txt"]').exists()).toBe(false);
  await key("ArrowRight");
  await key("ArrowRight");
  expect(active()?.textContent?.trim()).toBe("inner");
  await key("ArrowLeft");
  await key("ArrowLeft");
  expect(active()?.textContent?.trim()).toBe("a");
});

it("owns boundary and page navigation and renders the focused row", async () => {
  const files = Array.from({ length: 200 }, (_, i) => ({
    path: `f${String(i).padStart(3, "0")}.txt`,
  }));
  const { port, viewport, active, key } = setup(files, "flat");
  port.focus();
  expect((await key("End", { ctrlKey: true })).defaultPrevented).toBe(true);
  expect(active()?.getAttribute("data-path-tree-file")).toBe("f199.txt");
  expect(viewport.scrollTop).toBe(4312);
  await key("PageUp");
  expect(active()?.getAttribute("data-path-tree-file")).toBe("f195.txt");
  await key("Home", { metaKey: true });
  expect(viewport.scrollTop).toBe(0);
});

it("opens only the focused file on explicit Enter", async () => {
  const { wrapper, port, key } = setup();
  port.focus();
  await key("End");
  await key("Enter");
  expect(wrapper.emitted("open")).toMatchObject([[{ path: "z.txt" }]]);
});

it("preserves ordinary file mouse selection and opening", async () => {
  const { wrapper } = setup();
  const file = wrapper.get('[data-path-tree-file="z.txt"]');
  await file.trigger("click");
  await file.trigger("dblclick");
  expect(wrapper.emitted("select")).toMatchObject([[{ path: "z.txt" }]]);
  expect(wrapper.emitted("open")).toMatchObject([[{ path: "z.txt" }]]);
});

it.each([
  { key: "ArrowDown", isComposing: true },
  { key: "ArrowDown", keyCode: 229 },
  { key: "ArrowDown", altKey: true },
  { key: "ArrowDown", shiftKey: true },
  { key: "ArrowDown", ctrlKey: true },
  { key: "ArrowDown", metaKey: true },
  { key: "Enter", ctrlKey: true },
  { key: "Enter", metaKey: true },
  { key: "Enter", shiftKey: true },
  { key: "Enter", altKey: true },
])("isolates modified or composing input %j", async ({ key: pressed, ...init }) => {
  const { wrapper, port, key, active } = setup();
  port.focus();
  await nextTick();
  const before = active();
  const event = await key(pressed, init);
  expect(active()).toBe(before);
  expect(event.defaultPrevented).toBe(false);
  expect(wrapper.emitted("open")).toBeUndefined();
  expect(wrapper.emitted("select")).toBeUndefined();
});

it("ignores consumed keyboard events and repeated activation but repeats navigation", async () => {
  const { wrapper, port, key, active } = setup();
  port.focus();
  const consumed = new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true });
  consumed.preventDefault();
  port.dispatchEvent(consumed);
  await nextTick();
  expect(active()?.textContent?.trim()).toBe("a");
  await key("Enter", { repeat: true });
  expect(wrapper.findAll("[data-path-tree-file]")).toHaveLength(3);
  await key("ArrowDown", { repeat: true });
  expect(active()?.textContent?.trim()).toBe("inner");
  await key("End");
  await key("Enter", { repeat: true });
  await key(" ", { repeat: true });
  expect(wrapper.emitted("open")).toBeUndefined();
  expect(wrapper.emitted("select")).toBeUndefined();
  await key(" ");
  expect(wrapper.emitted("select")).toMatchObject([[{ path: "z.txt" }]]);
});

it("provides hierarchy metadata for virtual and same-path file/folder rows", async () => {
  const { wrapper, port, key, active } = setup([
    { path: "a", status: "D" },
    { path: "a/child.txt", status: "A" },
  ]);
  const rows = wrapper.findAll('[role="treeitem"]');
  expect(
    rows.map((r) => [
      r.attributes("aria-level"),
      r.attributes("aria-posinset"),
      r.attributes("aria-setsize"),
    ]),
  ).toEqual([
    ["1", "1", "2"],
    ["2", "1", "1"],
    ["1", "2", "2"],
  ]);
  expect(rows[0]!.attributes("aria-expanded")).toBe("true");
  expect(rows[2]!.attributes("aria-expanded")).toBeUndefined();
  port.focus();
  await key("End");
  expect(active()?.dataset.pathTreeKey).toBe("file:a");
  await key("ArrowLeft");
  expect(active()?.dataset.pathTreeKey).toBe("file:a");
  await key("Home");
  await key("ArrowLeft");
  await key("ArrowDown");
  await key("Enter");
  expect(wrapper.emitted("open")).toMatchObject([[{ path: "a", status: "D" }]]);
});

it("keeps stable logical focus across reordering, new objects and flat mode", async () => {
  const { wrapper, port, key, active } = setup();
  port.focus();
  await key("End");
  await wrapper.setProps({ files: [{ path: "0.txt" }, ...small.map((f) => ({ ...f })).reverse()] });
  expect(active()?.dataset.pathTreeFile).toBe("z.txt");
  await wrapper.setProps({ mode: "flat" });
  expect(active()?.dataset.pathTreeFile).toBe("z.txt");
  expect(active()?.getAttribute("aria-level")).toBe("1");
  await key("ArrowLeft");
  expect(active()?.dataset.pathTreeFile).toBe("z.txt");
  await wrapper.setProps({ mode: "tree" });
  expect(active()?.dataset.pathTreeFile).toBe("z.txt");
});

it("falls back to the surviving parent when a focused descendant disappears", async () => {
  const { wrapper, port, key, active } = setup();
  port.focus();
  await key("ArrowDown");
  await key("ArrowDown");
  await wrapper.setProps({ files: [{ path: "a/plain.txt" }, { path: "z.txt" }] });
  expect(active()?.textContent?.trim()).toBe("a");
  expect(wrapper.emitted("select")).toBeUndefined();
  expect(document.activeElement).toBe(port);
});

it("keeps focus through empty results and restores a single entry when files return", async () => {
  const { wrapper, port, key, active } = setup();
  port.focus();
  await key("End");
  await wrapper.setProps({ files: [] });
  expect(document.activeElement).toBe(port);
  expect(active()).toBeNull();
  expect(port.getAttribute("aria-describedby")).toBeTruthy();
  await key("Enter");
  expect(wrapper.emitted("open")).toBeUndefined();
  await wrapper.setProps({ files: [{ path: "new.txt" }] });
  await key("Enter");
  expect(wrapper.emitted("open")).toMatchObject([[{ path: "new.txt" }]]);
});

it("never references a recycled row as the active file", async () => {
  const { port, viewport, active, key } = setup(
    Array.from({ length: 200 }, (_, i) => ({ path: `f${String(i).padStart(3, "0")}.txt` })),
    "flat",
  );
  port.focus();
  await nextTick();
  expect(active()?.dataset.pathTreeFile).toBe("f000.txt");
  viewport.scrollTop = 3000;
  viewport.dispatchEvent(new Event("scroll"));
  await nextTick();
  expect(active()).toBeNull();
  expect(document.activeElement).toBe(port);
  await key("ArrowDown");
  expect(active()?.dataset.pathTreeFile).toBe("f001.txt");
  expect(viewport.scrollTop).toBe(22);
});

it("returns programmatic row focus to its stable owner without opening it", async () => {
  const { wrapper, port, active } = setup();
  wrapper.get<HTMLElement>('[data-path-tree-file="z.txt"]').element.focus();
  await nextTick();
  expect(document.activeElement).toBe(port);
  expect(active()?.dataset.pathTreeFile).toBe("z.txt");
  expect(wrapper.emitted("open")).toBeUndefined();
  expect(wrapper.emitted("select")).toBeUndefined();
});

it.each(["ContextMenu", "F10"])("opens the focused file menu with %s", async (pressed) => {
  const { wrapper, port, key } = setup();
  port.focus();
  await key("End");
  await key(pressed, { shiftKey: pressed === "F10" });
  expect(wrapper.emitted("context")).toMatchObject([[{ file: { path: "z.txt" } }]]);
  expect(wrapper.emitted("open")).toBeUndefined();
});

it.each(["navigation", "refresh", "blur", "unmount"])(
  "discards a queued menu after %s",
  async (change) => {
    const { wrapper, port, key } = setup();
    port.focus();
    await key("End");
    port.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true, cancelable: true }),
    );
    if (change === "navigation") await key("Home");
    else if (change === "refresh")
      wrapper.props("files").splice(0, wrapper.props("files").length, { path: "z.txt" });
    else if (change === "blur") {
      const button = document.createElement("button");
      document.body.append(button);
      button.focus();
    } else wrapper.unmount();
    await nextTick();
    expect(wrapper.emitted("context")).toBeUndefined();
  },
);

it("finds visible names by prefix and cycles matching initials", async () => {
  const { port, active, key } = setup(
    [{ path: "alpha.txt" }, { path: "beta.txt" }, { path: "bravo.txt" }, { path: "z.txt" }],
    "flat",
  );
  port.focus();
  await key("B", { shiftKey: true });
  expect(active()?.dataset.pathTreeFile).toBe("beta.txt");
  await key("b");
  expect(active()?.dataset.pathTreeFile).toBe("bravo.txt");
  await key("Home");
  await key("b");
  await key("r");
  expect(active()?.dataset.pathTreeFile).toBe("bravo.txt");
});

it("keeps a visible active row in view when its pane shrinks", async () => {
  const { port, viewport, active, key } = setup(
    Array.from({ length: 20 }, (_, i) => ({ path: `f${i}.txt` })),
    "flat",
  );
  resizeCallbacks[0]!();
  await nextTick();
  port.focus();
  await key("ArrowDown");
  await key("ArrowDown");
  await key("ArrowDown");
  const path = active()?.dataset.pathTreeFile;
  expect(viewport.scrollTop).toBe(0);
  Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 44 });
  resizeCallbacks[0]!();
  await nextTick();
  await nextTick();
  expect(viewport.scrollTop).toBe(44);
  expect(active()?.dataset.pathTreeFile).toBe(path);
  expect(document.activeElement).toBe(port);
});

it.each(["wheel", "outside-focus", "pending-wheel"])(
  "does not undo %s while resizing",
  async (reason) => {
    const { port, viewport, key } = setup(
      Array.from({ length: 200 }, (_, i) => ({ path: `f${String(i).padStart(3, "0")}.txt` })),
      "flat",
    );
    resizeCallbacks[0]!();
    await nextTick();
    port.focus();
    await key("ArrowDown");
    await key("ArrowDown");
    await key("ArrowDown");
    if (reason === "wheel") {
      viewport.scrollTop = 2200;
      viewport.dispatchEvent(new Event("scroll"));
      await nextTick();
    }
    if (reason === "outside-focus") {
      const button = document.createElement("button");
      document.body.append(button);
      button.focus();
    }
    Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 44 });
    resizeCallbacks[0]!();
    if (reason === "pending-wheel") {
      await nextTick();
      viewport.scrollTop = 2200;
      viewport.dispatchEvent(new Event("scroll"));
    }
    await nextTick();
    await nextTick();
    expect(viewport.scrollTop).toBe(reason === "outside-focus" ? 0 : 2200);
    if (reason === "outside-focus") expect(document.activeElement).not.toBe(port);
  },
);
