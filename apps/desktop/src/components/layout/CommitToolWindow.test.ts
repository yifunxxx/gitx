import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { reactive } from "vue";
import CommitToolWindow from "./CommitToolWindow.vue";
import ChangesTree from "@/features/commit/ChangesTree.vue";

const mocks = vi.hoisted(() => ({
  ws: {} as any,
  changes: {} as any,
  settings: {} as any,
  prompt: vi.fn(),
  dialog: vi.fn(),
  toast: vi.fn(),
  navigation: 0,
}));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.ws }));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => mocks.changes }));
vi.mock("@/stores/logStore", () => ({ useLogStore: () => ({}) }));
vi.mock("@/stores/jobsStore", () => ({ useJobsStore: () => ({}) }));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => ({}) }));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => mocks.settings }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => ({ commitControlsHidden: true }) }));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => ({ refreshOpState: vi.fn() }) }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({}) }));
vi.mock("@/stores/stashShelfStore", () => ({ useStashShelfStore: () => ({}) }));
vi.mock("@/stores/fileViewerStore", () => ({ useFileViewerStore: () => ({}) }));
vi.mock("@/stores/historyStore", () => ({ useHistoryStore: () => ({}) }));
vi.mock("@/composables/useToast", () => ({ toast: mocks.toast }));
vi.mock("@/composables/useConfirm", () => ({ promptDialog: mocks.prompt, confirmDialog: vi.fn() }));
vi.mock("@/composables/useDialog", () => ({ openDialog: mocks.dialog }));
vi.mock("@/actions", () => ({ runAction: vi.fn() }));
vi.mock("@/lib/backend", () => ({ getBackend: () => ({}) }));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const created = { lists: [{ id: "new-id", name: "new-list" }], assignments: [] };
let wrapper: ReturnType<typeof shallowMount>;
beforeEach(() => {
  vi.resetAllMocks();
  mocks.navigation = 1;
  mocks.ws = reactive({
    repoPath: "A",
    folderPath: "A",
    isRepo: true,
    navigationToken: () => mocks.navigation,
  });
  mocks.changes = reactive({
    stagingMode: false,
    loading: false,
    error: null,
    selectedPaths: ["first.txt"],
    checkedPaths: [],
    unstaged: [],
    unversioned: [],
    changelists: { lists: [] },
    refresh: vi.fn(),
    createChangelist: vi.fn().mockResolvedValue(created),
    moveToChangelist: vi.fn().mockResolvedValue(created),
  });
  mocks.settings = reactive({
    settings: { stagingMode: false, git: { changesListMode: "tree" } },
    emptySettings: () => ({ stagingMode: false, git: { changesListMode: "tree" } }),
    save: vi.fn(async (next: unknown) => {
      mocks.settings.settings = next;
    }),
  });
  wrapper = shallowMount(CommitToolWindow, {
    global: {
      stubs: {
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        FileListModeButton: false,
        CommitChangeSummary: false,
        Button: { template: "<button><slot /></button>" },
        Tip: { template: "<div><slot /></div>" },
        ContextMenuSurface: { template: "<div><slot /></div>" },
      },
    },
  });
});
afterEach(() => wrapper.unmount());

it("shows workspace status counts beside the Changes toolbar and skips ignored paths", async () => {
  mocks.changes.snapshot = {
    files: [
      { path: "new.txt", origPath: null, indexStatus: "?", worktreeStatus: "?", kind: "untracked" },
      { path: "edit.txt", origPath: null, indexStatus: ".", worktreeStatus: "M", kind: "modified" },
      { path: "gone.txt", origPath: null, indexStatus: ".", worktreeStatus: "D", kind: "deleted" },
      { path: "vendor.txt", origPath: null, indexStatus: "!", worktreeStatus: "!", kind: "ignored" },
    ],
  };
  await flushPromises();
  const toolbar = wrapper.get('[data-commit-toolbar]');
  const summary = toolbar.get('[data-commit-change-summary]');
  expect(summary.text()).toContain("+1");
  expect(summary.text()).toContain("~1");
  expect(summary.text()).toContain("−1");
  expect(summary.text()).not.toContain("vendor");
  expect(toolbar.element.lastElementChild).toBe(summary.element);
});

it("shares the toolbar write guard with Stage All and retries its exact paths after failure", async () => {
  mocks.changes.stagingMode = true;
  mocks.changes.selectedSection = "unstaged";
  mocks.changes.pathsForSection = () => ["first.txt"];
  mocks.changes.unstaged = [{ path: "first.txt" }];
  mocks.changes.unversioned = [{ path: "new.txt" }];
  let reject!: (error: Error) => void;
  const write = vi.fn().mockReturnValueOnce(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  mocks.changes.stage = write;
  await flushPromises();
  const all = wrapper.findAll("button").find((b) => b.text() === "commitTw.stageAll")!;
  const stage = wrapper.get('button[aria-label="actions.stage"]');
  await all.trigger("click");
  await all.trigger("click");
  await stage.trigger("click");
  expect(write).toHaveBeenCalledExactlyOnceWith(["first.txt", "new.txt"]);
  expect(all.attributes("aria-busy")).toBe("true");
  reject(new Error("index busy"));
  await flushPromises();
  expect(mocks.toast).toHaveBeenCalledWith({ title: "index busy" });
  await all.trigger("click");
  expect(write).toHaveBeenCalledTimes(2);
  const single = deferred<void>();
  write.mockReturnValueOnce(single.promise);
  await stage.trigger("click");
  await all.trigger("click");
  expect(write).toHaveBeenCalledTimes(3);
  single.resolve();
  mocks.changes.unstaged = [];
  mocks.changes.unversioned = [];
  await flushPromises();
  expect(all.attributes("disabled")).toBeDefined();
});

it("only stages a live unstaged selection and suppresses repeated toolbar writes", async () => {
  mocks.changes.stagingMode = true;
  mocks.changes.selectedSection = "staged";
  mocks.changes.pathsForSection = () => ["first.txt"];
  const pending = deferred<void>();
  mocks.changes.stage = vi.fn().mockReturnValue(pending.promise);
  await flushPromises();
  const stage = wrapper.get<HTMLButtonElement>('button[aria-label="actions.stage"]').element;
  stage.click();
  expect(mocks.changes.stage).not.toHaveBeenCalled();
  expect(stage.disabled).toBe(true);
  mocks.changes.selectedSection = "unstaged";
  await flushPromises();
  stage.click();
  stage.click();
  await flushPromises();
  expect(mocks.changes.stage).toHaveBeenCalledExactlyOnceWith(["first.txt"]);
  expect(stage.getAttribute("aria-busy")).toBe("true");
  pending.resolve();
  await flushPromises();
  for (const selection of [[], ["vanished.txt"], ["first.txt", "vanished.txt"]]) {
    mocks.changes.selectedPaths = selection;
    await flushPromises();
    expect(stage.disabled).toBe(true);
  }
});

it("guards manual status refresh while loading and when there is no repository", async () => {
  const button = wrapper.get('button[aria-label="actions.refreshStatus"]');
  const refresh = mocks.changes.refresh;
  refresh.mockClear().mockImplementation(() => {
    mocks.changes.loading = true;
  });
  await button.trigger("click");
  await button.trigger("click");
  expect(refresh).toHaveBeenCalledOnce();
  expect(button.attributes("aria-busy")).toBe("true");
  expect(button.attributes("aria-disabled")).toBe("true");
  mocks.changes.loading = false;
  await flushPromises();
  expect(button.attributes("aria-label")).toBe("actions.refreshStatus");
  await button.trigger("click");
  expect(refresh).toHaveBeenCalledTimes(2);
  mocks.changes.loading = false;
  mocks.ws.isRepo = false;
  await flushPromises();
  await button.trigger("click");
  expect(button.attributes("disabled")).toBeDefined();
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("guards pending file mode changes and retries without changing the Log preference", async () => {
  const button = wrapper.get('button[aria-label="commitTw.listModeToggleTipTree"]');
  const save = mocks.settings.save;
  let reject!: (error: Error) => void;
  save.mockReturnValueOnce(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  await button.trigger("click");
  await button.trigger("click");
  expect(save).toHaveBeenCalledOnce();
  expect(button.attributes("aria-busy")).toBe("true");
  reject(new Error("write failed"));
  await flushPromises();
  expect(mocks.toast).toHaveBeenCalledWith({
    title: "settings.saveFailed",
    description: "write failed",
  });
  expect(button.attributes("aria-pressed")).toBe("true");
  expect(button.attributes("aria-busy")).toBe("false");
  const current = { git: { changesListMode: "tree", logChangedFilesListMode: "tree" } };
  save.mockImplementationOnce(async (edit: (value: typeof current) => typeof current) => {
    mocks.settings.settings = edit(current);
  });
  await button.trigger("click");
  await flushPromises();
  expect(button.attributes("aria-pressed")).toBe("false");
  expect(mocks.settings.settings.git.logChangedFilesListMode).toBe("tree");
});

it("offers Unstage for a deleted addition in changelist mode to clear existing remnants", async () => {
  mocks.changes.snapshot = {
    files: [{ path: "first.txt", indexStatus: "A", worktreeStatus: "D", origPath: null }],
  };
  mocks.changes.pathsForSection = () => ["first.txt"];
  mocks.changes.unstage = vi.fn();
  wrapper.findComponent(ChangesTree).vm.$emit("context", {
    path: "first.txt",
    section: "changelist:default",
    x: 10,
    y: 10,
    header: false,
  });
  await flushPromises();
  const action = wrapper.findAll("button").find((button) => button.text() === "actions.unstage");
  expect(action).toBeDefined();
  await action!.trigger("click");
  expect(mocks.changes.unstage).toHaveBeenCalledWith(["first.txt"]);
});

it.each([
  { indexStatus: "A", worktreeStatus: ".", origPath: null },
  { indexStatus: "M", worktreeStatus: "D", origPath: null },
  { indexStatus: "R", worktreeStatus: "D", origPath: "old.txt" },
])("does not offer deleted-addition cleanup for %j", async (file) => {
  mocks.changes.snapshot = { files: [{ path: "first.txt", ...file }] };
  mocks.changes.pathsForSection = () => ["first.txt"];
  wrapper.findComponent(ChangesTree).vm.$emit("context", {
    path: "first.txt",
    section: "changelist:default",
    x: 10,
    y: 10,
    header: false,
  });
  await flushPromises();
  expect(wrapper.findAll("button").some((button) => button.text() === "actions.unstage")).toBe(
    false,
  );
});
it("rechecks deleted additions before using an already-open Unstage menu", async () => {
  mocks.changes.snapshot = {
    files: [{ path: "first.txt", indexStatus: "A", worktreeStatus: "D", origPath: null }],
  };
  mocks.changes.pathsForSection = () => ["first.txt"];
  mocks.changes.unstage = vi.fn();
  wrapper.findComponent(ChangesTree).vm.$emit("context", {
    path: "first.txt",
    section: "changelist:default",
    x: 10,
    y: 10,
    header: false,
  });
  await flushPromises();
  const action = wrapper.findAll("button").find((button) => button.text() === "actions.unstage")!;
  mocks.changes.snapshot.files[0].worktreeStatus = ".";
  await action.trigger("click");
  expect(mocks.changes.unstage).not.toHaveBeenCalled();
});

const clickNew = () =>
  wrapper
    .findAll("button")
    .find((b) => b.text() === "changelist.new")!
    .trigger("click");
async function clickMove() {
  wrapper.findComponent(ChangesTree).vm.$emit("context", {
    path: "first.txt",
    section: "changelist:default",
    x: 10,
    y: 10,
    header: false,
  });
  await flushPromises();
  await wrapper
    .findAll("button")
    .find((b) => b.text() === "commitTw.moveToChangelist")!
    .trigger("click");
}

it("does not create a list after navigation invalidates its naming dialog", async () => {
  const answer = deferred<string>();
  mocks.prompt.mockReturnValue(answer.promise);
  await clickNew();
  mocks.navigation += 2;
  answer.resolve("new-list");
  await flushPromises();
  expect(mocks.changes.createChangelist).not.toHaveBeenCalled();
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("does not move files after navigation invalidates the dialog", async () => {
  const answer = deferred<{
    paths: string[];
    targetListId: string | null;
    newName: string | null;
  } | null>();
  mocks.dialog.mockReturnValue(answer.promise);
  await clickMove();
  mocks.navigation += 1;
  answer.resolve({ paths: ["first.txt"], targetListId: null, newName: "new-list" });
  await flushPromises();
  expect(mocks.changes.createChangelist).not.toHaveBeenCalled();
  expect(mocks.changes.moveToChangelist).not.toHaveBeenCalled();
});

it("retains the selected files and uses the created list result for a move", async () => {
  const answer = deferred<{
    paths: string[];
    targetListId: string | null;
    newName: string | null;
  } | null>();
  mocks.dialog.mockReturnValue(answer.promise);
  await clickMove();
  mocks.changes.selectedPaths.splice(0, 1, "other.txt");
  answer.resolve({ paths: ["first.txt"], targetListId: null, newName: "new-list" });
  await flushPromises();
  expect(mocks.changes.createChangelist).toHaveBeenCalledWith("new-list", false);
  expect(mocks.changes.moveToChangelist).toHaveBeenCalledWith(["first.txt"], "new-id");
  expect(mocks.toast).toHaveBeenCalledOnce();
});

it("does not continue a move when creating its target list fails or becomes stale", async () => {
  mocks.dialog.mockResolvedValue({
    paths: ["first.txt"],
    targetListId: null,
    newName: "new-list",
  });
  mocks.changes.createChangelist.mockResolvedValue(null);
  await clickMove();
  await flushPromises();
  expect(mocks.changes.moveToChangelist).not.toHaveBeenCalled();
  expect(mocks.toast).not.toHaveBeenCalled();
});
