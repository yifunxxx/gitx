import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, reactive, shallowRef } from "vue";
import MergeDialog from "./MergeDialog.vue";

const mocks = vi.hoisted(() => ({
  workspace: {} as any,
  rewrite: {} as any,
  branches: {} as any,
  dialog: {} as any,
  close: vi.fn(),
}));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => mocks.rewrite }));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => mocks.branches }));
vi.mock("@/composables/useDialog", () => ({
  useDialogState: () => mocks.dialog,
  useDialogStack: () => computed(() => [mocks.dialog.value]),
  closeDialog: mocks.close,
}));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

let wrapper: ReturnType<typeof mount> | undefined;
const submit = () => wrapper!.findAll("button").at(-1)!;
const checkbox = (name: string) =>
  wrapper!
    .findAll("label")
    .find((l) => l.text() === name)!
    .get<HTMLInputElement>("input");
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.workspace = reactive({
    repoPath: "A",
    repoId: "A",
    isRepo: true,
    navigation: 1,
    navigationToken() {
      return this.navigation;
    },
    branch: { head: "main" },
  });
  mocks.dialog = shallowRef({ id: 42 });
  mocks.rewrite = reactive({ busy: false, merge: vi.fn() });
  mocks.branches = reactive({
    refresh: vi.fn().mockResolvedValue(true),
    refs: {
      local: [
        { name: "main", isHead: true },
        { name: "topic", isHead: false },
      ],
    },
  });
});
afterEach(() => wrapper?.unmount());

it("waits for branch loading and blocks writes after loading fails", async () => {
  mocks.branches.refresh.mockImplementationOnce(async () => {
    mocks.branches.error = "cannot read refs";
    return false;
  });
  wrapper = mount(MergeDialog);
  expect(submit().attributes("disabled")).toBeDefined();
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toContain("cannot read refs");
  await submit().trigger("click");
  expect(mocks.rewrite.merge).not.toHaveBeenCalled();
  await wrapper
    .findAll("button")
    .find((b) => b.text() === "empty.retry")!
    .trigger("click");
  await flushPromises();
  await submit().trigger("click");
  expect(mocks.rewrite.merge).toHaveBeenCalledOnce();
});

it("selects branches with one checkbox interaction and rejects incompatible merge options", async () => {
  wrapper = mount(MergeDialog);
  await flushPromises();
  expect(checkbox("topic").element.checked).toBe(true);
  await checkbox("topic").setValue(false);
  expect(submit().attributes("disabled")).toBeDefined();
  await checkbox("topic").setValue(true);
  await checkbox("merge.squashChanges").setValue(true);
  expect(checkbox("merge.noFastForward").element.disabled).toBe(true);
  expect(checkbox("merge.fastForwardOnly").element.disabled).toBe(true);
  await submit().trigger("click");
  expect(mocks.rewrite.merge).toHaveBeenCalledWith(
    expect.objectContaining({ branches: ["topic"], squash: true, noFf: false, ffOnly: false }),
  );
});

it("retains input after failure and cancellation, and retries only on request", async () => {
  mocks.rewrite.merge
    .mockRejectedValueOnce(new Error("index locked"))
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ outcome: "success" });
  wrapper = mount(MergeDialog);
  await flushPromises();
  await checkbox("merge.customMessage").setValue(true);
  expect(submit().attributes("disabled")).toBeDefined();
  await wrapper.get('[aria-label="merge.commitMessage"]').setValue("keep 中文 message");
  await submit().trigger("click");
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toContain("index locked");
  expect(mocks.close).not.toHaveBeenCalled();
  await submit().trigger("click");
  await flushPromises();
  expect(mocks.close).not.toHaveBeenCalled();
  await submit().trigger("click");
  await flushPromises();
  expect(mocks.rewrite.merge.mock.lastCall[0].message).toBe("keep 中文 message");
  expect(mocks.close).toHaveBeenCalledWith(true, 42);
});

it("prevents duplicate submissions and does not close a replacement dialog", async () => {
  const pending = deferred<unknown>();
  mocks.rewrite.merge.mockReturnValue(pending.promise);
  wrapper = mount(MergeDialog);
  await flushPromises();
  await submit().trigger("click");
  await submit().trigger("click");
  await wrapper.get('[role="dialog"]').trigger("keydown", { key: "Escape" });
  expect(mocks.rewrite.merge).toHaveBeenCalledOnce();
  expect(mocks.close).not.toHaveBeenCalled();
  mocks.dialog.value = { id: 43 };
  pending.resolve({ outcome: "success" });
  await flushPromises();
  expect(mocks.close).not.toHaveBeenCalled();
});

it("invalidates a pending branch load after repository navigation", async () => {
  const pending = deferred<void>();
  mocks.branches.refresh.mockReturnValue(pending.promise);
  wrapper = mount(MergeDialog);
  mocks.workspace.repoPath = "B";
  mocks.workspace.repoPath = "A";
  pending.resolve();
  await flushPromises();
  await submit().trigger("click");
  expect(mocks.rewrite.merge).not.toHaveBeenCalled();
  expect(mocks.close.mock.calls.every((call) => call[0] === false && call[1] === 42)).toBe(true);
});

it("can be dismissed after a navigation starts but cannot submit to the old repository", async () => {
  wrapper = mount(MergeDialog);
  await flushPromises();
  mocks.workspace.navigationToken = () => 2;
  await submit().trigger("click");
  expect(mocks.rewrite.merge).not.toHaveBeenCalled();
  await wrapper.get('[role="dialog"]').trigger("keydown", { key: "Escape" });
  expect(mocks.close).toHaveBeenCalledWith(false, 42);
});

it("loads once after a rewrite already in progress finishes", async () => {
  mocks.rewrite.busy = true;
  wrapper = mount(MergeDialog);
  await flushPromises();
  expect(mocks.branches.refresh).not.toHaveBeenCalled();
  mocks.rewrite.busy = false;
  await flushPromises();
  expect(mocks.branches.refresh).toHaveBeenCalledOnce();
  mocks.rewrite.busy = true;
  await flushPromises();
  mocks.rewrite.busy = false;
  await flushPromises();
  expect(mocks.branches.refresh).toHaveBeenCalledOnce();
});

it.each([true, false])("waits for a replacement branch refresh (success=%s)", async (success) => {
  const original = deferred<boolean>();
  mocks.branches.refresh.mockImplementationOnce(() => {
    mocks.branches.loading = true;
    return original.promise;
  });
  mocks.branches.hasFreshRefs = () => success;
  wrapper = mount(MergeDialog);
  original.resolve(false);
  await flushPromises();
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  expect(submit().attributes("disabled")).toBeDefined();
  mocks.branches.loading = false;
  await flushPromises();
  expect(wrapper.find('[role="alert"]').exists()).toBe(!success);
  expect(submit().attributes("disabled") === undefined).toBe(success);
});

it("reports waiting, reading branches, and submitting a merge separately", async () => {
  const read = deferred<boolean>();
  const merge = deferred<void>();
  mocks.rewrite.busy = true;
  mocks.branches.refresh.mockReturnValue(read.promise);
  mocks.rewrite.merge.mockImplementation(async () => {
    await merge.promise;
    throw new Error("index locked");
  });
  wrapper = mount(MergeDialog);
  const status = () => wrapper!.get('[role="status"]').text();
  expect(status()).toBe("merge.waitingForOperation");
  expect(submit().text()).toBe("merge.mergeTitle");
  mocks.rewrite.busy = false;
  await flushPromises();
  expect(status()).toBe("merge.loadingBranches");
  read.resolve(true);
  await flushPromises();
  expect(wrapper.find('[role="status"]').text()).toBe("");
  await submit().trigger("click");
  expect(status()).toBe("operations.merge");
  expect(submit().attributes("disabled")).toBeDefined();
  merge.resolve();
  await flushPromises();
  expect(status()).toBe("");
  expect(wrapper.get('[role="alert"]').text()).toContain("index locked");
  expect(checkbox("topic").element.checked).toBe(true);
  expect(submit().attributes("disabled")).toBeUndefined();
});
