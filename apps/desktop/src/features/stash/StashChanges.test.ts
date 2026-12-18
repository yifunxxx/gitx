import { flushPromises, mount } from "@vue/test-utils";
import { expect, it, vi } from "vitest";
import StashChanges from "./StashChanges.vue";

vi.mock("@/stores/stashShelfStore", () => ({ useStashShelfStore: () => ({ busy: false, applyStashFile: mock.apply }) }));
const mock = vi.hoisted(() => ({ apply: vi.fn(), files: vi.fn(), details: vi.fn(), open: vi.fn() }));
vi.mock("@/lib/backend", () => ({ getBackend: () => ({ logChangedFiles: mock.files, logCommitDetails: mock.details }) }));
vi.mock("@/composables/useRepositoryAction", () => ({ useRepositoryAction: () => () => ({ path: "A", current: () => true }) }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({ openRevDiff: mock.open }) }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
const file = (path: string, status = "M", origPath: string | null = null) => ({ path, status, origPath });

it("compares tracked files to the base and untracked files to an absent file, using the corresponding immutable revisions", async () => {
  mock.open.mockClear();
  mock.details.mockResolvedValue({ parents: ["parent", "index", "untracked-commit"] });
  mock.files.mockImplementation(async ({ sha }) => sha === "saved" ? [file("after.txt", "R100", "before.txt")] : [file("new.txt", "A")]);
  const view = mount(StashChanges, { props: { sha: "saved", refresh: 0 } });
  try {
    await flushPromises();
    expect(view.text()).toContain("stash.untrackedFiles");
    await view.get('[aria-label="actions.showDiff"]').trigger("click");
    expect(mock.open).toHaveBeenLastCalledWith("after.txt", "saved^1", "saved", "before.txt");
    const untracked = view.findAll('[role="tree"]').at(-1)!;
    await untracked.get('[role="treeitem"]').trigger("click");
    await view.get('[aria-label="actions.showDiff"]').trigger("click");
    expect(mock.open).toHaveBeenLastCalledWith("new.txt", "EMPTY", "untracked-commit", undefined);
    await view.get('[aria-label="stash.compareLocal"]').trigger("click");
    expect(mock.open).toHaveBeenLastCalledWith("new.txt", "WORKTREE", "untracked-commit", undefined);
    await view.get('[aria-label="stash.applySelected"]').trigger("click");
    expect(mock.apply).toHaveBeenCalledWith("saved", "new.txt", true);
  } finally { view.unmount(); }
});

it("does not replace the current file tree with a late response for a different stash", async () => {
  let resolve!: (files: ReturnType<typeof file>[]) => void;
  mock.details.mockResolvedValue({ parents: ["parent", "index"] });
  mock.files.mockImplementation(({ sha }) => sha === "old" ? new Promise((done) => { resolve = done; }) : Promise.resolve([file("current.txt")]));
  const view = mount(StashChanges, { props: { sha: "old", refresh: 0 } });
  try {
    await view.setProps({ sha: "new" });
    await flushPromises();
    resolve([file("old.txt")]);
    await flushPromises();
    expect(view.text()).toContain("current.txt");
    expect(view.text()).not.toContain("old.txt");
  } finally { view.unmount(); }
});
