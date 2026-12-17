import { afterEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, ref } from "vue";
import ContextMenuSurface from "./ContextMenuSurface.vue";
import DialogHost from "./DialogHost.vue";
import { closeDialog, openDialog } from "@/composables/useDialog";

enableAutoUnmount(afterEach);
afterEach(() => {
  document.body.innerHTML = "";
});

function key(key: string, options: KeyboardEventInit = {}, target = document.activeElement!) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
  target.dispatchEvent(event);
  return event;
}
async function fixture(
  slot = '<button role="menuitem" id="first">First</button><button role="menuitem" disabled>Disabled</button><button role="menuitem" id="last">Last</button>',
  resolveReturnFocus?: () => HTMLElement | null,
) {
  const opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
  const menu = mount(ContextMenuSurface, {
    props: { open: false, anchorX: 10, anchorY: 10, label: "Actions", resolveReturnFocus },
    slots: { default: slot },
    attachTo: document.body,
  });
  await menu.setProps({ open: true });
  await flushPromises();
  const panel = () => document.querySelector<HTMLElement>('[role="menu"]')!;
  return { menu, opener, panel };
}

it("focuses enabled items and cycles with arrows, Home and End", async () => {
  const { panel } = await fixture();
  expect(panel().getAttribute("aria-label")).toBe("Actions");
  expect(document.activeElement?.id).toBe("first");
  key("ArrowUp");
  expect(document.activeElement?.id).toBe("last");
  key("ArrowDown");
  expect(document.activeElement?.id).toBe("first");
  key("End");
  expect(document.activeElement?.id).toBe("last");
  key("Home");
  expect(document.activeElement?.id).toBe("first");
  panel().focus();
  key("ArrowUp");
  expect(document.activeElement?.id).toBe("last");
});

it.each(["Escape", "Tab"])("closes on %s and restores its opener", async (shortcut) => {
  const { menu, opener } = await fixture();
  expect(key(shortcut).defaultPrevented).toBe(true);
  expect(menu.emitted("close")).toHaveLength(1);
  await menu.setProps({ open: false });
  expect(document.activeElement).toBe(opener);
});

it("closes on Shift+Tab but ignores modified navigation and composition", async () => {
  const { menu } = await fixture();
  for (const modifier of ["ctrlKey", "altKey", "metaKey", "shiftKey", "isComposing"]) {
    for (const shortcut of ["ArrowDown", "End", "Escape"]) {
      const event = key(shortcut, { [modifier]: true });
      if (modifier !== "isComposing" && shortcut !== "Escape")
        expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement?.id).toBe("first");
      expect(menu.emitted("close")).toBeUndefined();
    }
  }
  key("Tab", { shiftKey: true });
  expect(menu.emitted("close")).toHaveLength(1);
});

it("activates once with Enter or Space, suppressing held and modified activation", async () => {
  await fixture();
  const clicked = vi.fn();
  const item = document.getElementById("first")!;
  item.addEventListener("click", clicked);
  for (const shortcut of ["Enter", " "]) {
    item.focus();
    expect(key(shortcut, {}, item).defaultPrevented).toBe(true);
    item.focus();
    key(shortcut, { repeat: true }, item);
    for (const modifier of ["ctrlKey", "altKey", "metaKey", "shiftKey", "isComposing"]) {
      item.focus();
      key(shortcut, { [modifier]: true }, item);
    }
  }
  expect(clicked).toHaveBeenCalledTimes(2);
});

it("keeps menu keys local without intercepting another input or dialog", async () => {
  const { menu } = await fixture();
  const globalKey = vi.fn();
  window.addEventListener("keydown", globalKey);
  try {
    key("ArrowDown");
    key("Delete");
    expect(globalKey).not.toHaveBeenCalled();
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    const event = key("ArrowDown");
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(input);
    expect(globalKey).toHaveBeenCalledOnce();
    await menu.setProps({ open: false });
    expect(document.activeElement).toBe(input);
  } finally {
    window.removeEventListener("keydown", globalKey);
  }
});

it("does not navigate while editing an input within the panel", async () => {
  await fixture('<input id="filter" /><button role="menuitem" id="first">First</button>');
  const input = document.getElementById("filter")!;
  input.focus();
  const event = key("Home");
  expect(event.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(input);
});

it("leaves nested dialog input and Escape to the dialog", async () => {
  const { menu } = await fixture(
    '<div role="dialog"><input id="nested-input" /></div><button role="menuitem" id="first">First</button>',
  );
  const input = document.getElementById("nested-input")!;
  input.focus();
  expect(key("Home").defaultPrevented).toBe(false);
  expect(key("Escape").defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(input);
  expect(menu.emitted("close")).toBeUndefined();
});

it("recovers focus when an active command becomes disabled", async () => {
  await fixture();
  (document.getElementById("first") as HTMLButtonElement).disabled = true;
  await vi.waitFor(() => expect(document.activeElement?.id).toBe("last"));
});

it("skips hidden and aria-disabled items and recovers when the active item disappears", async () => {
  await fixture(
    '<button role="menuitem" id="first">First</button><div hidden><button role="menuitem">Hidden</button></div><button role="menuitem" aria-disabled="true">Unavailable</button><button role="menuitem" id="last">Last</button>',
  );
  key("ArrowDown");
  expect(document.activeElement?.id).toBe("last");
  document.getElementById("last")!.remove();
  await vi.waitFor(() => expect(document.activeElement?.id).toBe("first"));
});

it("keeps an all-disabled menu focusable and navigates when an action becomes enabled", async () => {
  const { panel } = await fixture('<button role="menuitem" disabled id="first">First</button>');
  expect(document.activeElement).toBe(panel());
  (document.getElementById("first") as HTMLButtonElement).disabled = false;
  await flushPromises();
  key("ArrowDown");
  expect(document.activeElement?.id).toBe("first");
});

it("restores focus on unmount and leaves no keyboard handler behind", async () => {
  const { menu, opener } = await fixture();
  menu.unmount();
  expect(document.activeElement).toBe(opener);
  expect(key("Escape").defaultPrevented).toBe(false);
});

it("resolves the current logical opener when its original DOM has been recycled", async () => {
  const target = document.createElement("button");
  document.body.append(target);
  const { menu, opener } = await fixture(undefined, () => target);
  opener.textContent = "Different item now";
  await menu.setProps({ open: false });
  expect(document.activeElement).toBe(target);
});

it.each(["null", "detached", "hidden"])(
  "does not fall back to stale DOM for a %s target",
  async (state) => {
    const target = state === "null" ? null : document.createElement("button");
    if (state === "hidden") {
      target!.hidden = true;
      document.body.append(target!);
    }
    const { menu, opener } = await fixture(undefined, () => target);
    await menu.setProps({ open: false });
    expect(document.activeElement).toBe(document.body);
    expect(document.activeElement).not.toBe(opener);
  },
);

it("captures the resolver for each menu session and releases it on close", async () => {
  const first = document.createElement("button");
  const second = document.createElement("button");
  document.body.append(first, second);
  const { menu, opener } = await fixture(undefined, () => first);
  await menu.setProps({ resolveReturnFocus: () => second });
  await menu.setProps({ open: false });
  expect(document.activeElement).toBe(first);
  opener.focus();
  await menu.setProps({ open: true });
  await flushPromises();
  menu.unmount();
  expect(document.activeElement).toBe(second);
});

it("does not invoke a return resolver after focus moves outside the menu", async () => {
  const resolveReturnFocus = vi.fn(() => document.createElement("button"));
  const { menu } = await fixture(undefined, resolveReturnFocus);
  const input = document.createElement("input");
  document.body.append(input);
  input.focus();
  await menu.setProps({ open: false });
  expect(resolveReturnFocus).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input);
});

it("does not focus after unmount during opening", async () => {
  const opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
  const menu = mount(ContextMenuSurface, {
    props: { open: true, anchorX: 0, anchorY: 0 },
    slots: { default: '<button role="menuitem">Action</button>' },
    attachTo: document.body,
  });
  menu.unmount();
  await flushPromises();
  expect(document.activeElement).toBe(opener);
});

it.each([false, true])(
  "returns from a dialog to its opener (logical resolver: %s)",
  async (logical) => {
    const opener = document.createElement("button");
    const logicalOpener = document.createElement("button");
    document.body.append(opener, logicalOpener);
    opener.focus();
    const opened = ref(true);
    const Dialog = defineComponent({
      template: '<div role="dialog"><input id="dialog-input" /></div>',
    });
    mount(
      defineComponent({
        setup: () => () => [
          h(DialogHost),
          h(
            ContextMenuSurface,
            {
              open: opened.value,
              anchorX: 0,
              anchorY: 0,
              resolveReturnFocus: logical ? () => logicalOpener : undefined,
              onClose: () => {
                opened.value = false;
              },
            },
            {
              default: () =>
                h(
                  "button",
                  {
                    role: "menuitem",
                    onClick: () => {
                      opened.value = false;
                      void openDialog(Dialog);
                    },
                  },
                  "Open dialog",
                ),
            },
          ),
        ],
      }),
      { attachTo: document.body },
    );
    await flushPromises();
    key("Enter");
    await flushPromises();
    expect(document.activeElement?.id).toBe("dialog-input");
    expect(key("Home").defaultPrevented).toBe(false);
    closeDialog(null);
    await nextTick();
    await nextTick();
    expect(document.activeElement).toBe(logical ? logicalOpener : opener);
  },
);

it("highlights on pointer movement without moving focus and continues from that row", async () => {
  const { panel } = await fixture();
  expect(panel().hasAttribute("data-positioned")).toBe(true);
  const last = panel().querySelector<HTMLElement>("#last")!;
  last.dispatchEvent(new Event("pointermove", { bubbles: true }));
  expect(last.hasAttribute("data-pointer-active")).toBe(true);
  expect(document.activeElement?.id).toBe("first");
  const activate = vi.fn();
  last.addEventListener("click", activate);
  key("Enter");
  expect(activate).toHaveBeenCalledOnce();
  last.focus();
  key("ArrowUp");
  expect(last.hasAttribute("data-pointer-active")).toBe(false);
  expect(document.activeElement?.id).toBe("first");
});

it("ignores disabled rows, consumes internal context clicks and closes on window deactivation", async () => {
  const { menu, panel } = await fixture();
  panel().querySelector(":disabled")!.dispatchEvent(new Event("pointermove", { bubbles: true }));
  expect(panel().querySelector("[data-pointer-active]")).toBeNull();
  const event = new MouseEvent("contextmenu", { cancelable: true, bubbles: true });
  panel().dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(menu.emitted("close")).toBeUndefined();
  window.dispatchEvent(new Event("blur"));
  expect(menu.emitted("close")).toHaveLength(1);
  await menu.setProps({ open: false });
  window.dispatchEvent(new Event("blur"));
  expect(menu.emitted("close")).toHaveLength(1);
});
