import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { reactive } from "vue";
import RollbackChangesDialog from "./RollbackChangesDialog.vue";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  changes: {} as any,
  current: vi.fn(() => true),
}));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/composables/useDialog", () => ({
  closeDialog: mocks.close,
  useDialogState: () => ({ value: { id: 42 } }),
}));
vi.mock("@/composables/useRepositoryAction", () => ({
  useRepositoryAction: () => () => ({ current: mocks.current }),
}));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => mocks.changes }));
enableAutoUnmount(afterEach);
afterEach(() => vi.clearAllMocks());
beforeEach(() => mocks.current.mockReturnValue(true));

function file(path: string) {
  return {
    path,
    origPath: null,
    indexStatus: "M",
    worktreeStatus: ".",
    kind: "modified" as const,
  };
}

it("preselects the opening paths and returns the adjusted set", async () => {
  mocks.changes = reactive({
    staged: [file("first.txt"), file("second.txt")],
    unstaged: [file("third.txt")],
    unversioned: [],
  });
  const wrapper = mount(RollbackChangesDialog, {
    props: { initialPaths: ["first.txt", "second.txt"] },
    attachTo: document.body,
  });
  await flushPromises();
  await wrapper
    .findAll('input[type="checkbox"]')
    .find((box) => box.attributes("aria-label") === "third.txt")!
    .setValue(true);
  await wrapper
    .findAll('input[type="checkbox"]')
    .find((box) => box.attributes("aria-label") === "second.txt")!
    .setValue(false);
  await wrapper.get("form").trigger("submit");
  expect(mocks.close).toHaveBeenCalledExactlyOnceWith({ paths: ["first.txt", "third.txt"] }, 42);
});

it("cancels when the repository source is no longer current", async () => {
  mocks.changes = reactive({ staged: [file("only.txt")], unstaged: [], unversioned: [] });
  mocks.current.mockReturnValue(false);
  const wrapper = mount(RollbackChangesDialog, {
    props: { initialPaths: ["only.txt"] },
    attachTo: document.body,
  });
  await wrapper.get("form").trigger("submit");
  expect(mocks.close).not.toHaveBeenCalled();
});

it("includes and preselects an untracked file without selecting unrelated changes", async () => {
  mocks.changes = reactive({
    staged: [file("existing.txt")],
    unstaged: [],
    unversioned: [{ ...file("new.sql"), indexStatus: "?", worktreeStatus: "?", kind: "untracked" }],
  });
  const wrapper = mount(RollbackChangesDialog, { props: { initialPaths: ["new.sql"] } });
  await wrapper.get("form").trigger("submit");
  expect(mocks.close).toHaveBeenCalledExactlyOnceWith({ paths: ["new.sql"] }, 42);
});

it("does not fall back to all files when the opening file has disappeared", async () => {
  mocks.changes = reactive({ staged: [file("keep.txt")], unstaged: [], unversioned: [] });
  const wrapper = mount(RollbackChangesDialog, { props: { initialPaths: ["gone.sql"] } });
  await wrapper.get("form").trigger("submit");
  expect(mocks.close).not.toHaveBeenCalled();
  expect(wrapper.get('button[type="submit"]').attributes("disabled")).toBeDefined();
});

it("does not reselect files when status refreshes after the user cleared selection", async () => {
  mocks.changes = reactive({ staged: [file("keep.txt")], unstaged: [], unversioned: [] });
  const wrapper = mount(RollbackChangesDialog, { props: { initialPaths: ["keep.txt"] } });
  await wrapper.get('input[type="checkbox"]').setValue(false);
  mocks.changes.staged = [file("keep.txt"), file("unrelated.txt")];
  await flushPromises();
  await wrapper.get("form").trigger("submit");
  expect(mocks.close).not.toHaveBeenCalled();
  expect(wrapper.get('button[type="submit"]').attributes("disabled")).toBeDefined();
});
