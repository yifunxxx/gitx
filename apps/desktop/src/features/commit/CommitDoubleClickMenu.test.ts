import { afterEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import CommitDoubleClickMenu from "./CommitDoubleClickMenu.vue";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";

vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
enableAutoUnmount(afterEach);

afterEach(() => { document.body.innerHTML = ""; });

it("opens a submenu anchored to the trigger, exposes three radio choices, and returns focus on Left", async () => {
  const wrapper = mount(CommitDoubleClickMenu, { props: { value: null }, attachTo: document.body });
  const trigger = wrapper.get('[aria-haspopup="menu"]');
  (trigger.element as HTMLElement).focus();
  await trigger.trigger("keydown", { key: "ArrowRight" });
  await flushPromises();
  const panel = wrapper.getComponent(ContextMenuSurface);
  expect(panel.props("submenuAnchor")).toBe(trigger.element);
  const radio = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
  expect(radio().map((item) => item.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
  expect(document.activeElement).toBe(radio()[0]);
  radio()[2]!.click();
  expect(wrapper.emitted("select")).toEqual([[false]]);
  await wrapper.setProps({ value: false });
  expect(radio()[2]!.getAttribute("aria-checked")).toBe("true");
  radio()[2]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
  await flushPromises();
  expect(trigger.attributes("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(trigger.element);
});
