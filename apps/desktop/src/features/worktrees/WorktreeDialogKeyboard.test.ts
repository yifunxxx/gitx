import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { defineComponent } from "vue";
import DialogHost from "@/components/common/DialogHost.vue";
import { closeDialog, openDialog, useDialogStack } from "@/composables/useDialog";
import CreateWorktreeDialog from "./CreateWorktreeDialog.vue";
import OpenRefWorktreeDialog from "./OpenRefWorktreeDialog.vue";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  openRef: vi.fn(),
  workspace: { repoPath: "A" },
}));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/stores/worktreesStore", () => ({ useWorktreesStore: () => mocks }));
vi.mock("@/lib/backend", () => ({
  getBackend: () => ({ worktreeDefaultPath: async () => ({ path: "A-review" }) }),
}));

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.resetAllMocks();
  while (useDialogStack().value.length) closeDialog(null);
});
afterEach(() => {
  while (useDialogStack().value.length) closeDialog(null);
});

const parent = defineComponent({ template: '<div role="dialog"><button>Parent</button></div>' });
const forms = [
  { name: "create", component: CreateWorktreeDialog, action: () => mocks.create },
  { name: "open-ref", component: OpenRefWorktreeDialog, action: () => mocks.openRef },
] as const;

async function openForm(form: (typeof forms)[number]) {
  mount(DialogHost, { attachTo: document.body });
  void openDialog(parent);
  await flushPromises();
  const answer = openDialog(form.component);
  await flushPromises();
  const panel = document.querySelector<HTMLFormElement>("form")!;
  const inputs = panel.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"])');
  const draft = inputs[1]!;
  draft.value = form.name === "create" ? "feature/draft" : "12";
  draft.dispatchEvent(new Event("input", { bubbles: true }));
  await flushPromises();
  draft.focus();
  return { panel, draft, answer };
}

function escape(kind: string) {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
    isComposing: kind === "composing",
    repeat: kind === "repeat",
  });
  if (kind === "229") Object.defineProperty(event, "keyCode", { value: 229 });
  if (kind === "prevented") event.preventDefault();
  return event;
}

for (const form of forms) {
  it.each(["composing", "229", "prevented", "repeat"])(
    `keeps the ${form.name} draft when Escape is %s`,
    async (kind) => {
      const { draft } = await openForm(form);
      const value = draft.value;
      const ids = useDialogStack().value.map((dialog) => dialog.id);
      draft.dispatchEvent(escape(kind));
      await flushPromises();
      expect(useDialogStack().value.map((dialog) => dialog.id)).toEqual(ids);
      expect(draft.isConnected).toBe(true);
      expect(draft.value).toBe(value);
      expect(form.action()).not.toHaveBeenCalled();
    },
  );

  it(`closes only the idle ${form.name} dialog on a normal Escape`, async () => {
    const { draft, answer } = await openForm(form);
    const parentId = useDialogStack().value[0]!.id;
    const event = escape("normal");
    draft.dispatchEvent(event);
    await flushPromises();
    expect(await answer).toBeNull();
    expect(useDialogStack().value.map((dialog) => dialog.id)).toEqual([parentId]);
    expect(form.action()).not.toHaveBeenCalled();
  });

  it(`blocks Escape while ${form.name} writes and permits it after failure`, async () => {
    let reject!: (reason: Error) => void;
    form.action().mockReturnValueOnce(
      new Promise((_resolve, no) => {
        reject = no;
      }),
    );
    const { panel, draft, answer } = await openForm(form);
    panel.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flushPromises();
    const ids = useDialogStack().value.map((dialog) => dialog.id);
    expect(form.action()).toHaveBeenCalledOnce();
    panel.dispatchEvent(escape("normal"));
    await flushPromises();
    expect(useDialogStack().value.map((dialog) => dialog.id)).toEqual(ids);
    reject(new Error("fixture write failed"));
    await flushPromises();
    expect(panel.querySelector('[role="alert"]')?.textContent).toContain("fixture write failed");
    expect(draft.value).toBe(form.name === "create" ? "feature/draft" : "12");
    draft.dispatchEvent(escape("normal"));
    await flushPromises();
    expect(await answer).toBeNull();
    expect(useDialogStack().value).toHaveLength(1);
  });

  it(`keeps the ${form.name} Cancel button working`, async () => {
    const { panel, answer } = await openForm(form);
    panel.querySelector<HTMLButtonElement>('button[type="button"]')!.click();
    await flushPromises();
    expect(await answer).toBeNull();
    expect(useDialogStack().value).toHaveLength(1);
    expect(form.action()).not.toHaveBeenCalled();
  });
}
