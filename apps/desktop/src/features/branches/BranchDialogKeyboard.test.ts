import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import DialogHost from "@/components/common/DialogHost.vue";
import { closeDialog, openDialog, useDialogStack } from "@/composables/useDialog";
import NewBranchDialog from "./NewBranchDialog.vue";
import RenameBranchDialog from "./RenameBranchDialog.vue";
import { i18n } from "@/i18n";

let host: ReturnType<typeof mount>;
beforeEach(() => {
  i18n.global.locale.value = "en";
  host = mount(DialogHost, { attachTo: document.body, global: { plugins: [i18n] } });
});
afterEach(() => { host.unmount(); });

const cases = [
  { name: "create", component: NewBranchDialog, props: { startPoint: "refs/heads/main" },
    label: "Create", result: { name: "feature/中文", checkout: true, force: false } },
  { name: "rename", component: RenameBranchDialog, props: { oldName: "topic", hasUpstream: true },
    label: "Rename", result: { newName: "feature/中文", unsetUpstream: true } },
] as const;
const guardedEvents = ["composing", "legacy-ime", "repeat", "consumed"] as const;

function key(target: Element, name: string, kind: string = "normal") {
  const event = new KeyboardEvent("keydown", {
    key: name, bubbles: true, cancelable: true,
    isComposing: kind === "composing", repeat: kind === "repeat",
  });
  if (kind === "legacy-ime") Object.defineProperty(event, "keyCode", { value: 229 });
  if (kind === "consumed") event.preventDefault();
  target.dispatchEvent(event);
  return event;
}

async function fixture(config: typeof cases[number]) {
  const parent = openDialog({ template: '<div role="dialog"><input value="parent draft" /></div>' });
  await flushPromises();
  const result = openDialog(config.component, config.props);
  await flushPromises();
  const input = host.get('[data-dialog-host]:last-child input:not([type="checkbox"])');
  await input.setValue("feature/中文");
  return { input, result, parent, ids: useDialogStack().value.map(item => item.id) };
}

describe.each(cases)("$name branch dialog keyboard", config => {
  it.each(guardedEvents)("keeps the draft and does not submit a %s Enter", async kind => {
    const { input, result, ids } = await fixture(config);
    key(input.element, "Enter", kind);
    await flushPromises();
    expect(useDialogStack().value.map(item => item.id)).toEqual(ids);
    expect((input.element as HTMLInputElement).value).toBe("feature/中文");
    key(input.element, "Enter");
    await flushPromises();
    expect(await result).toEqual(config.result);
    expect(useDialogStack().value.map(item => item.id)).toEqual(ids.slice(0, 1));
  });

  it.each(guardedEvents)("does not close the draft on a %s Escape", async kind => {
    const { input, result, ids } = await fixture(config);
    key(input.element, "Escape", kind);
    await flushPromises();
    expect(useDialogStack().value.map(item => item.id)).toEqual(ids);
    key(input.element, "Escape");
    await flushPromises();
    expect(await result).toBeNull();
    expect(useDialogStack().value.map(item => item.id)).toEqual(ids.slice(0, 1));
  });

  it("submits a normal Enter once and leaves the parent open", async () => {
    const { input, result, ids } = await fixture(config);
    const event = key(input.element, "Enter");
    await flushPromises();
    expect(await result).toEqual(config.result);
    expect(event.defaultPrevented).toBe(true);
    expect(useDialogStack().value.map(item => item.id)).toEqual(ids.slice(0, 1));
  });

  it("preserves explicit submit and cancel buttons", async () => {
    const { result, ids } = await fixture(config);
    const panel = host.get('[data-dialog-host]:last-child');
    await panel.findAll("button").find(button => button.text() === config.label)!.trigger("click");
    await flushPromises();
    expect(await result).toEqual(config.result);
    expect(useDialogStack().value.map(item => item.id)).toEqual(ids.slice(0, 1));
    const next = openDialog(config.component, config.props);
    await flushPromises();
    await host.get('[data-dialog-host]:last-child').findAll("button").find(button => button.text() === "Cancel")!.trigger("click");
    expect(await next).toBeNull();
    expect(useDialogStack().value.map(item => item.id)).toEqual(ids.slice(0, 1));
  });

  it("does not submit an empty name", async () => {
    const { input, result, ids } = await fixture(config);
    await input.setValue("   ");
    key(input.element, "Enter");
    await flushPromises();
    expect(useDialogStack().value.map(item => item.id)).toEqual(ids);
    closeDialog(null, ids.at(-1));
    expect(await result).toBeNull();
  });
});
