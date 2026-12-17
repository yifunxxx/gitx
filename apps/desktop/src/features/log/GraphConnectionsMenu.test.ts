import { afterEach, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import GraphConnectionsMenu from "./GraphConnectionsMenu.vue";
import { placeSubmenu } from "@/lib/contextMenu";

vi.mock("vue-i18n", () => ({
  useI18n: () => ({
    t: (key: string, args: Record<string, unknown>) => `${key}:${args.sha ?? args.count}`,
  }),
}));
let wrapper: VueWrapper;
const open = ref(false),
  disabled = ref(false);
const actions = ref(
  Array.from({ length: 40 }, (_, lane) => ({
    jump: {
      lane,
      color: lane,
      direction: "down" as const,
      targetSubject: "",
      targetSha: `sha${lane}`,
      targetLabel: `sha${lane}`,
    },
    label: `log.graphJumpDown:sha${lane}`,
    title: `log.graphJumpDown:sha${lane}`,
    subject: "",
    run: vi.fn(async () => {}),
  })),
);
const key = (name: string, options: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
    ...options,
  });
  document.activeElement!.dispatchEvent(event);
  return event;
};
const trigger = () => document.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
const menus = () => [...document.querySelectorAll<HTMLElement>('[role="menu"]')];
function pointer(element: HTMLElement, type: string, pointerType = "mouse") {
  const event = new Event(type);
  Object.defineProperty(event, "pointerType", { value: pointerType });
  element.dispatchEvent(event);
}
async function fixture() {
  open.value = true;
  disabled.value = false;
  const opener = document.createElement("button");
  opener.id = "opener";
  document.body.append(opener);
  opener.focus();
  wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(
          ContextMenuSurface,
          {
            open: open.value,
            anchorX: 50,
            anchorY: 40,
            onClose: () => (open.value = false),
          },
          () => [
            h(GraphConnectionsMenu, {
              actions: actions.value,
              disabled: disabled.value,
              onSelect: (action) => {
                open.value = false;
                void action.run();
              },
            }),
            h("button", { role: "menuitem", id: "ordinary" }, "Ordinary"),
          ],
        ),
    }),
    { attachTo: document.body },
  );
  await flushPromises();
  return opener;
}
async function expand() {
  key("ArrowRight");
  await flushPromises();
}
afterEach(() => {
  wrapper?.unmount();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each(["ArrowLeft", "Escape"])(
  "closes only the child on %s and supports reopening",
  async (shortcut) => {
    await fixture();
    await expand();
    expect(menus()).toHaveLength(2);
    expect(trigger().getAttribute("aria-controls")).toBe(menus()[1]!.id);
    key(shortcut);
    await flushPromises();
    expect(menus()).toHaveLength(1);
    expect(document.activeElement).toBe(trigger());
    await expand();
    expect(document.activeElement?.textContent).toContain("sha0");
  },
);

it.each(["Enter", " "])(
  "opens with %s, supports last connection and calls it once",
  async (shortcut) => {
    await fixture();
    key(shortcut);
    await flushPromises();
    expect(menus()).toHaveLength(2);
    key("End");
    expect(document.activeElement?.textContent).toContain("sha39");
    key(shortcut, { repeat: true });
    expect(menus()).toHaveLength(2);
    key(shortcut);
    await flushPromises();
    expect(actions.value[39]!.run).toHaveBeenCalledTimes(1);
    expect(menus()).toHaveLength(0);
    expect(document.activeElement?.id).toBe("opener");
    actions.value[39]!.run.mockClear();
  },
);

it("keeps modified, repeated and composing Right local without opening", async () => {
  await fixture();
  for (const option of ["ctrlKey", "metaKey", "altKey", "shiftKey", "repeat", "isComposing"])
    key("ArrowRight", { [option]: true });
  await flushPromises();
  expect(menus()).toHaveLength(1);
});

it("opens on hover without stealing focus and tolerates the gap between panels", async () => {
  await fixture();
  vi.useFakeTimers();
  pointer(trigger(), "pointerenter");
  await vi.advanceTimersByTimeAsync(150);
  await flushPromises();
  expect(menus()).toHaveLength(2);
  expect(document.activeElement).toBe(trigger());
  pointer(trigger(), "pointerleave");
  await vi.advanceTimersByTimeAsync(100);
  pointer(menus()[1]!, "pointerenter");
  await vi.advanceTimersByTimeAsync(250);
  expect(menus()).toHaveLength(2);
  pointer(menus()[1]!, "pointerleave");
  await vi.advanceTimersByTimeAsync(200);
  await flushPromises();
  expect(menus()).toHaveLength(1);
});

it("ignores touch hover but opens with a pointer click", async () => {
  await fixture();
  vi.useFakeTimers();
  pointer(trigger(), "pointerenter", "touch");
  await vi.advanceTimersByTimeAsync(300);
  expect(menus()).toHaveLength(1);
  trigger().click();
  await flushPromises();
  expect(menus()).toHaveLength(2);
});

it("cancels a pending hover when keyboard focus leaves the trigger", async () => {
  await fixture();
  vi.useFakeTimers();
  pointer(trigger(), "pointerenter");
  document.getElementById("ordinary")!.focus();
  await vi.advanceTimersByTimeAsync(300);
  await flushPromises();
  expect(menus()).toHaveLength(1);
  expect(document.activeElement?.id).toBe("ordinary");
});

it("cancels hover work and releases document listeners on unmount", async () => {
  await fixture();
  vi.useFakeTimers();
  pointer(trigger(), "pointerenter");
  wrapper.unmount();
  await vi.advanceTimersByTimeAsync(500);
  expect(menus()).toHaveLength(0);
  await fixture();
  const add = vi.spyOn(document, "addEventListener"),
    remove = vi.spyOn(document, "removeEventListener");
  await expand();
  const listener = add.mock.calls.find(([name]) => name === "focusin")![1];
  wrapper.unmount();
  await flushPromises();
  expect(remove).toHaveBeenCalledWith("focusin", listener);
  expect(menus()).toHaveLength(0);
});

it.each(["Tab", "outside", "parent-close"])(
  "dismisses the whole menu family on %s",
  async (mode) => {
    const opener = await fixture();
    await expand();
    if (mode === "Tab") key("Tab");
    else if (mode === "outside") menus()[0]!.parentElement!.click();
    else open.value = false;
    await flushPromises();
    expect(menus()).toHaveLength(0);
    expect(document.activeElement).toBe(opener);
  },
);

it("closes the child when another parent command gains focus without stealing it", async () => {
  await fixture();
  await expand();
  const ordinary = document.getElementById("ordinary")!;
  ordinary.focus();
  await flushPromises();
  expect(menus()).toHaveLength(1);
  expect(document.activeElement).toBe(ordinary);
});

it("closes the child when actions are replaced or disabled", async () => {
  await fixture();
  await expand();
  actions.value = [...actions.value];
  await flushPromises();
  expect(menus()).toHaveLength(1);
  expect(document.activeElement).toBe(trigger());
  await expand();
  disabled.value = true;
  await flushPromises();
  expect(menus()).toHaveLength(1);
  expect(trigger().disabled).toBe(true);
});

it("keeps external focus on parent unmount", async () => {
  await fixture();
  await expand();
  const input = document.createElement("input");
  document.body.append(input);
  input.focus();
  wrapper.unmount();
  await flushPromises();
  expect(document.activeElement).toBe(input);
});

it("closes on parent scrolling but permits child scrolling", async () => {
  await fixture();
  await expand();
  menus()[1]!.dispatchEvent(new Event("scroll"));
  await flushPromises();
  expect(menus()).toHaveLength(2);
  menus()[0]!.dispatchEvent(new Event("scroll"));
  await flushPromises();
  expect(menus()).toHaveLength(1);
});

it("places long submenus within the viewport, flipping left near the right edge", () => {
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(800);
  vi.spyOn(window, "innerHeight", "get").mockReturnValue(600);
  expect(placeSubmenu({ left: 50, right: 250, top: 200 }, 280, 90)).toEqual({
    x: 254,
    y: 196,
    maxHeight: 90,
  });
  expect(placeSubmenu({ left: 570, right: 790, top: 500 }, 280, 1300)).toEqual({
    x: 286,
    y: 10,
    maxHeight: 580,
  });
});

it("keeps the focused connection available when the pointer leaves", async () => {
  await fixture();
  await expand();
  vi.useFakeTimers();
  pointer(menus()[1]!, "pointerleave");
  key("End");
  await vi.advanceTimersByTimeAsync(250);
  expect(menus()).toHaveLength(2);
  expect(document.activeElement?.textContent).toContain("sha39");
  key("Escape");
  await flushPromises();
  expect(document.activeElement).toBe(trigger());
});

it("highlights a hovered connection without focusing its button and closes on leave", async () => {
  await fixture();
  vi.useFakeTimers();
  pointer(trigger(), "pointerenter");
  await vi.advanceTimersByTimeAsync(150);
  await flushPromises();
  const child = menus()[1]!;
  const item = child.querySelector("button")!;
  // Model a separate pointer event after Vue has attached the new panel listeners.
  await vi.advanceTimersByTimeAsync(1);
  item.dispatchEvent(new MouseEvent("pointermove", { bubbles: true }));
  expect(item.hasAttribute("data-pointer-active")).toBe(true);
  expect(document.activeElement).toBe(child);
  pointer(child, "pointerleave");
  await vi.advanceTimersByTimeAsync(250);
  expect(menus()).toHaveLength(1);
});
