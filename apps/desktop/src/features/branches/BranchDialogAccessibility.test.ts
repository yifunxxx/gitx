import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import DialogHost from "@/components/common/DialogHost.vue";
import { closeDialog, openDialog, useDialogStack } from "@/composables/useDialog";
import { i18n } from "@/i18n";
import NewBranchDialog from "./NewBranchDialog.vue";
import RenameBranchDialog from "./RenameBranchDialog.vue";

let host: ReturnType<typeof mount>;
beforeEach(() => { host = mount(DialogHost, { attachTo: document.body, global: { plugins: [i18n] } }); });
afterEach(() => { host.unmount(); i18n.global.locale.value = "en"; });

const cases = [
  { kind: "create", component: NewBranchDialog, props: { startPoint: "refs/heads/feature/中文" },
    en: { title: "Create New Branch", name: "Branch name", submit: "Create", checkbox: "Checkout branch" },
    zh: { title: "新建分支", name: "分支名称", submit: "创建", checkbox: "创建后检出分支" },
    result: { name: "feature/中文", checkout: true, force: false } },
  { kind: "rename", component: RenameBranchDialog, props: { oldName: "feature/原名", hasUpstream: true },
    en: { title: "Rename Branch", name: "New branch name", submit: "Rename", checkbox: "Unset upstream" },
    zh: { title: "重命名分支", name: "新分支名称", submit: "重命名", checkbox: "取消上游关联" },
    result: { newName: "feature/中文", unsetUpstream: true } },
] as const;

const related = (element: Element, attribute: string) => (element.getAttribute(attribute) ?? "")
  .split(/\s+/).filter(Boolean).map(id => document.getElementById(id));

describe.each(cases)("$kind branch form accessibility", config => {
  it.each(["en", "zh-CN"] as const)("names its dialog and input in %s, preserving submit values", async locale => {
    i18n.global.locale.value = locale;
    const copy = locale === "en" ? config.en : config.zh;
    const result = openDialog(config.component, config.props);
    await flushPromises();
    const panel = host.get('[data-dialog-host]:last-child');
    const dialog = panel.get('[role="dialog"]');
    expect(dialog.attributes("aria-modal")).toBe("true");
    expect(related(dialog.element, "aria-labelledby").map(el => el?.textContent).join(" ")).toBe(copy.title);
    const input = panel.get('input:not([type="checkbox"])');
    expect((input.element as HTMLInputElement).labels?.[0]?.textContent).toBe(copy.name);
    expect(panel.text()).toContain(copy.checkbox);
    expect(panel.text()).toContain(locale === "en" ? "Cancel" : "取消");
    expect(document.activeElement).toBe(input.element);
    await input.setValue(" feature/中文 ");
    await panel.findAll("button").find(button => button.text() === copy.submit)!.trigger("click");
    expect(await result).toEqual(config.result);
  });

  it("updates visible labels when the language changes with a draft open", async () => {
    i18n.global.locale.value = "en";
    const result = openDialog(config.component, config.props);
    await flushPromises();
    const input = host.get('input:not([type="checkbox"])');
    await input.setValue("feature/中文");
    i18n.global.locale.value = "zh-CN";
    await flushPromises();
    expect(host.text()).toContain(config.zh.title);
    expect(host.text()).toContain(config.zh.name);
    expect((input.element as HTMLInputElement).value).toBe("feature/中文");
    closeDialog(null); expect(await result).toBeNull();
  });

  it("uses distinct title and input associations for stacked forms", async () => {
    openDialog(config.component, config.props); await flushPromises();
    openDialog(config.component, config.props); await flushPromises();
    const inputs = host.findAll('input:not([type="checkbox"])');
    const dialogs = host.findAll('[role="dialog"]');
    expect(dialogs).toHaveLength(2);
    expect(inputs[0]!.attributes("id")).toBeTruthy();
    expect(inputs[0]!.attributes("id")).not.toBe(inputs[1]!.attributes("id"));
    expect(dialogs[0]!.attributes("aria-labelledby")).not.toBe(dialogs[1]!.attributes("aria-labelledby"));
    expect(useDialogStack().value).toHaveLength(2);
  });
});

it.each(["en", "zh-CN"] as const)("associates an invalid new branch message with the input in %s", async locale => {
  i18n.global.locale.value = locale;
  openDialog(NewBranchDialog, { startPoint: "HEAD" }); await flushPromises();
  const input = host.get('input:not([type="checkbox"])');
  await input.setValue("bad..name");
  expect(input.attributes("aria-invalid")).toBe("true");
  expect(related(input.element, "aria-describedby").map(el => el?.textContent).join(" "))
    .toContain(locale === "en" ? "Invalid characters in branch name" : "分支名称包含无效字符");
  const button = host.findAll("button").find(b => b.text() === (locale === "en" ? "Create" : "创建"))!;
  expect(button.attributes("disabled")).toBeDefined();
  await input.setValue("valid/name");
  expect(input.attributes("aria-invalid")).not.toBe("true");
  expect(button.attributes("disabled")).toBeUndefined();
});
