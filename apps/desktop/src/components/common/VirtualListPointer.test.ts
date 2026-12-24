import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { h } from "vue";
import VirtualList from "./VirtualList.vue";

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
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
function list(variable = false) {
  const activate = vi.fn();
  const items = Array.from({ length: 1000 }, (_, id) => ({ id, label: `row-${id}` }));
  const wrapper = mount(VirtualList, {
    attachTo: document.body,
    props: {
      items,
      itemHeight: 20,
      getKey: (item: any) => item.id,
      getItemHeight: variable ? () => 20 : undefined,
      recycleKeys: true,
      overscan: 2,
    },
    slots: {
      default: ({ item }: any) =>
        h(
          "button",
          {
            "data-row": item.id,
            onPointerdown: (e: Event) => e.stopPropagation(),
            onClick: () => activate("click", item.id),
            onDblclick: () => activate("double", item.id),
            onContextmenu: () => activate("menu", item.id),
            onAuxclick: () => activate("aux", item.id),
            onDragstart: () => activate("drag", item.id),
          },
          item.label,
        ),
    },
  });
  const port = wrapper.get(".overflow-auto");
  Object.defineProperty(port.element, "clientHeight", { configurable: true, value: 400 });
  const replace = () => wrapper.setProps({ items: items.map((x) => ({ ...x, id: x.id + 1000 })) });
  return { wrapper, port, items, activate, replace };
}
function mouse(target: Element, type: string, options: MouseEventInit = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, ...options });
  target.dispatchEvent(event);
  return event;
}

describe.each([false, true])("pointer identity with variable heights=%s", (variable) => {
  it.each([
    ["click", 0],
    ["contextmenu", 2],
    ["auxclick", 1],
    ["dragstart", 0],
  ] as const)("blocks %s after a held row is rebound", async (type, button) => {
    const { wrapper, activate, replace } = list(variable);
    const pressed = wrapper.get('[data-row="5"]');
    await pressed.trigger("pointerdown", { button });
    await replace();
    expect(wrapper.get('[data-row="1005"]').element).toBe(pressed.element);
    await pressed.trigger("pointerup", { button });
    expect(mouse(pressed.element, type, { button }).defaultPrevented).toBe(true);
    expect(activate).not.toHaveBeenCalled();
  });
  it("blocks a double-click sequence spanning different row identities", async () => {
    const { wrapper, activate, replace } = list(variable);
    const pressed = wrapper.get('[data-row="5"]');
    await pressed.trigger("pointerdown", { button: 0 });
    mouse(pressed.element, "click");
    await replace();
    await pressed.trigger("pointerdown", { button: 0 });
    expect(mouse(pressed.element, "click", { detail: 2 }).defaultPrevented).toBe(true);
    expect(mouse(pressed.element, "dblclick", { detail: 2 }).defaultPrevented).toBe(true);
    expect(activate.mock.calls).toEqual([["click", 5]]);
    await pressed.trigger("pointerdown", { button: 0 });
    mouse(pressed.element, "click");
    expect(activate.mock.calls).toEqual([
      ["click", 5],
      ["click", 1005],
    ]);
  });
  it("preserves same-key refresh and ordinary double-clicks", async () => {
    const { wrapper, items, activate } = list(variable);
    const pressed = wrapper.get('[data-row="5"]');
    await pressed.trigger("pointerdown", { button: 0 });
    await wrapper.setProps({ items: items.map((x) => ({ ...x, label: `${x.label} refreshed` })) });
    mouse(pressed.element, "click");
    await pressed.trigger("pointerdown", { button: 0 });
    mouse(pressed.element, "click", { detail: 2 });
    mouse(pressed.element, "dblclick", { detail: 2 });
    expect(activate.mock.calls).toEqual([
      ["click", 5],
      ["click", 5],
      ["double", 5],
    ]);
  });
  it("protects a pressed row while keeping the virtual pool bounded during scrolling", async () => {
    const { wrapper, port, activate } = list(variable);
    const pressed = wrapper.get('[data-row="5"]');
    await pressed.trigger("pointerdown", { button: 0 });
    port.element.scrollTop = 5000;
    await port.trigger("scroll");
    expect(pressed.element.isConnected).toBe(true);
    expect(mouse(pressed.element, "click").defaultPrevented).toBe(true);
    expect(activate).not.toHaveBeenCalled();
    expect(wrapper.findAll("button").length).toBeLessThan(65);
  });
  it("allows keyboard activation and keyboard menus after an old gesture", async () => {
    const { wrapper, activate, replace } = list(variable);
    const pressed = wrapper.get('[data-row="5"]');
    await pressed.trigger("pointerdown", { button: 2 });
    await replace();
    mouse(pressed.element, "click", { detail: 0 });
    await pressed.trigger("keydown", { key: "ContextMenu" });
    mouse(pressed.element, "contextmenu", { button: 2, detail: 0 });
    expect(activate.mock.calls).toEqual([
      ["click", 1005],
      ["menu", 1005],
    ]);
  });
  it("forgets stale mouse state when a later gesture starts outside the list", async () => {
    const { wrapper, activate, replace } = list(variable);
    const pressed = wrapper.get('[data-row="5"]');
    await pressed.trigger("pointerdown", { button: 2 });
    await replace();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(mouse(pressed.element, "contextmenu", { button: 2 }).defaultPrevented).toBe(false);
    expect(activate).toHaveBeenCalledExactlyOnceWith("menu", 1005);
  });
  it("clears history on window blur and supports a fresh press", async () => {
    const { wrapper, activate, replace } = list(variable);
    const pressed = wrapper.get('[data-row="5"]');
    await pressed.trigger("pointerdown", { button: 0 });
    mouse(pressed.element, "click");
    await replace();
    window.dispatchEvent(new Event("blur"));
    await pressed.trigger("pointerdown", { button: 0 });
    mouse(pressed.element, "click");
    expect(activate.mock.calls).toEqual([
      ["click", 5],
      ["click", 1005],
    ]);
  });
  it("invalidates an old gesture even when a slot changes back to its original key", async () => {
    const { wrapper, items, activate, replace } = list(variable);
    const pressed = wrapper.get('[data-row="5"]');
    await pressed.trigger("pointerdown", { button: 0 });
    await replace();
    await wrapper.setProps({ items });
    expect(mouse(pressed.element, "click").defaultPrevented).toBe(true);
    expect(activate).not.toHaveBeenCalled();
  });
  it("clears a canceled pointer sequence without blocking a subsequent context action", async () => {
    const { wrapper, activate, replace } = list(variable);
    const pressed = wrapper.get('[data-row="5"]');
    await pressed.trigger("pointerdown", { button: 0 });
    await replace();
    window.dispatchEvent(new Event("pointercancel"));
    mouse(pressed.element, "contextmenu", { button: 2 });
    expect(activate).toHaveBeenCalledExactlyOnceWith("menu", 1005);
  });
});

it("leaves non-recycled lists and standalone synthetic actions unchanged", async () => {
  const { wrapper, activate } = list();
  await wrapper.setProps({ recycleKeys: false });
  const target = wrapper.get('[data-row="5"]').element;
  mouse(target, "dblclick", { detail: 2 });
  expect(activate).toHaveBeenCalledExactlyOnceWith("double", 5);
});

it("removes the capture listener when unmounted", () => {
  const add = vi.spyOn(window, "addEventListener"),
    remove = vi.spyOn(window, "removeEventListener");
  const { wrapper } = list();
  const callback = add.mock.calls.find(
    (call) => call[0] === "pointerdown" && call[2] === true,
  )?.[1];
  expect(callback).toBeTypeOf("function");
  wrapper.unmount();
  expect(remove).toHaveBeenCalledWith("pointerdown", callback, true);
  add.mockRestore();
  remove.mockRestore();
});
