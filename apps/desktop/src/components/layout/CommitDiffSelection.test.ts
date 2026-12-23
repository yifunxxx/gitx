import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { reactive } from "vue";
import CommitToolWindow from "./CommitToolWindow.vue";
import ChangesTree from "@/features/commit/ChangesTree.vue";
import { runAction } from "@/actions";
import { registerVcsActions } from "@/actions/definitions/vcs";
import type { ActionDef } from "@/actions/types";
import type { ChangesSection } from "@/stores/changesStore";

const mocks = vi.hoisted(() => ({
  changes: {} as any,
  settings: {} as any,
  openFileDiff: vi.fn(),
  openLocal: vi.fn(),
  openStaged: vi.fn(),
  diffState: {} as any,
  layout: {} as any,
  actions: new Map<string, ActionDef>(),
}));
vi.mock("@/features/commit/useAmendTree", () => ({ useAmendTree: () => ({ value: null, __v_isRef: true }) }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock("@/stores/workspaceStore", () => ({
  useWorkspaceStore: () => ({
    repoPath: "repo",
    repoId: "repo",
    folderPath: "repo",
    isRepo: true,
    navigationToken: () => 1,
  }),
}));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => mocks.changes }));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => mocks.settings }));
vi.mock("@/stores/diffStore", () => ({
  useDiffStore: () => mocks.diffState,
}));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => mocks.layout }));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => ({ refreshOpState: vi.fn() }) }));
vi.mock("@/stores/syncStore", () => ({ useSyncStore: () => ({ updating: false }) }));
vi.mock("@/stores/commitStore", () => ({ useCommitStore: () => ({}) }));
vi.mock("@/stores/stashShelfStore", () => ({ useStashShelfStore: () => ({}) }));
vi.mock("@/stores/fileViewerStore", () => ({ useFileViewerStore: () => ({ open: mocks.openLocal, openStaged: mocks.openStaged }) }));
vi.mock("@/stores/historyStore", () => ({ useHistoryStore: () => ({}) }));
vi.mock("@/stores/logStore", () => ({ useLogStore: () => ({}) }));
vi.mock("@/stores/jobsStore", () => ({ useJobsStore: () => ({}) }));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => ({}) }));
vi.mock("@/stores/compareStore", () => ({ useCompareStore: () => ({}) }));
vi.mock("@/stores/repoAtRevStore", () => ({ useRepoAtRevStore: () => ({}) }));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn() }));
vi.mock("@/composables/useConfirm", () => ({ promptDialog: vi.fn(), confirmDialog: vi.fn() }));
vi.mock("@/lib/backend", () => ({ getBackend: () => ({}) }));
vi.mock("@/actions", () => ({ runAction: vi.fn() }));
vi.mock("@/actions/registry", () => ({
  registerAction: (action: ActionDef) => mocks.actions.set(action.id, action),
}));

let wrapper: ReturnType<typeof shallowMount>;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.openFileDiff.mockResolvedValue(undefined);
  mocks.layout = reactive({ commitControlsHidden: true, activeEditorKind: "welcome" });
  mocks.diffState = reactive({ openFileDiff: mocks.openFileDiff, tabs: [], activeId: null });
  mocks.changes = reactive({
    stagingMode: false,
    loading: false,
    error: null,
    selectedPaths: ["中文 added.txt"],
    checkedPaths: [],
    unversioned: [],
    selectedSection: "changelist:default",
    staged: [],
    unstaged: [],
    changelists: { lists: [] },
    refresh: vi.fn(),
  });
  mocks.settings = reactive({
    settings: { stagingMode: false, git: { changesListMode: "tree" } },
    emptySettings: () => ({ stagingMode: false, git: { changesListMode: "tree" } }),
    save: vi.fn(async (next: (state: unknown) => unknown) => {
      mocks.settings.settings = next(mocks.settings.settings);
    }),
  });
  registerVcsActions();
  wrapper = shallowMount(CommitToolWindow, {
    global: {
      stubs: {
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        Button: { template: "<button><slot /></button>" },
        Tip: { template: "<div><slot /></div>" },
        ContextMenuSurface: { template: "<div><slot /></div>" },
      },
    },
  });
});
afterEach(() => wrapper.unmount());

async function open(entry: "tree" | "context" | "shortcut", section: ChangesSection) {
  const path = mocks.changes.selectedPaths[0];
  mocks.changes.selectedSection = section;
  if (entry === "tree") {
    wrapper.findComponent(ChangesTree).vm.$emit("openDiff", path, section);
  } else if (entry === "context") {
    wrapper.findComponent(ChangesTree).vm.$emit("context", { path, section, x: 10, y: 10 });
    await flushPromises();
    await wrapper
      .findAll("button")
      .find((b) => b.text() === "commitTw.showDiff")!
      .trigger("click");
  } else {
    await mocks.actions.get("Diff.ShowDiff")!.run({
      repoIds: ["repo"],
      selection: {},
      source: "shortcut",
      place: "changes",
    });
  }
  await flushPromises();
}

describe.each(["tree", "context", "shortcut"] as const)("%s change diff", (entry) => {
  function args(left: string, right: string, leftPath?: string) {
    return ["中文 added.txt", left, right, ...(
      leftPath || entry === "tree" ? [{ ...(leftPath ? { leftPath } : {}), ...(entry === "tree" ? { commitPreview: true } : {}) }] : []
    )];
  }
  it.each(["UU", "AA", "UD", "DU"])(
    "shows a read-only HEAD/worktree comparison for %s in every changes section",
    async (status) => {
      const change = {
        path: "中文 added.txt",
        kind: "unmerged",
        indexStatus: status[0],
        worktreeStatus: status[1],
      };
      mocks.changes.staged = [change];
      mocks.changes.unstaged = [change];
      for (const section of ["conflicts", "staged", "unstaged", "changelist:default"] as const) {
        mocks.openFileDiff.mockClear();
        await open(entry, section);
        expect(mocks.openFileDiff).toHaveBeenCalledExactlyOnceWith(...args("head", "worktree"));
      }
    },
  );

  it.each(["R", "C"])(
    "compares the original HEAD path for staged %s changes",
    async (indexStatus) => {
      mocks.changes.staged = [{ path: "中文 added.txt", origPath: "old name.txt", indexStatus }];
      await open(entry, "changelist:default");
      expect(mocks.openFileDiff).toHaveBeenCalledExactlyOnceWith(...args("head", "worktree", "old name.txt"));
    },
  );

  it("uses the original HEAD path for a renamed changelist file including its worktree edits", async () => {
    mocks.changes.staged = [{ path: "中文 added.txt", origPath: "old name.txt", indexStatus: "R" }];
    mocks.changes.unstaged = [{ path: "中文 added.txt" }];
    await open(entry, "changelist:default");
    expect(mocks.openFileDiff).toHaveBeenCalledExactlyOnceWith(...args("head", "worktree", "old name.txt"));
  });

  it.each(["added", "modified", "deleted", "renamed"])(
    "shows a staged-only %s in a changelist",
    async (kind) => {
      mocks.changes.staged = [{ path: "中文 added.txt", kind }];
      // Other files' unstaged changes must not affect the selected file.
      mocks.changes.unstaged = [{ path: "other.txt", kind: "modified" }];
      await open(entry, "changelist:default");
      expect(mocks.openFileDiff).toHaveBeenCalledExactlyOnceWith(...args("head", "worktree"));
    },
  );

  it("shows all HEAD-to-worktree edits when a changelist file has both staging layers", async () => {
    mocks.changes.staged = [{ path: "中文 added.txt" }];
    mocks.changes.unstaged = [{ path: "中文 added.txt" }];
    await open(entry, "changelist:default");
    expect(mocks.openFileDiff).toHaveBeenCalledExactlyOnceWith(...args("head", "worktree"));
  });

  it.each(["unstaged", "unversioned", "ignored", "changelist:other"] as ChangesSection[])(
    "uses the appropriate base for %s without a staged-only change",
    async (section) => {
      await open(entry, section);
      if (entry === "tree" && section === "ignored") {
        expect(mocks.openLocal).toHaveBeenCalledExactlyOnceWith("中文 added.txt");
        expect(mocks.openFileDiff).not.toHaveBeenCalled();
      } else {
        const base = section === "unversioned" || section.startsWith("changelist:") ? "head" : "index";
        expect(mocks.openFileDiff).toHaveBeenCalledExactlyOnceWith(...args(base, "worktree"));
      }
    },
  );

  it("honors explicit staged and unstaged sections for the same mixed file", async () => {
    mocks.changes.staged = [{ path: "中文 added.txt" }];
    mocks.changes.unstaged = [{ path: "中文 added.txt" }];
    await open(entry, "staged");
    expect(mocks.openFileDiff).toHaveBeenLastCalledWith(...args("head", "index"));
    await open(entry, "unstaged");
    expect(mocks.openFileDiff).toHaveBeenLastCalledWith(...args("index", "worktree"));
  });
});

it("offers the conflict resolver, not ordinary file writes, on a conflict row", async () => {
  const path = mocks.changes.selectedPaths[0];
  mocks.changes.selectedSection = "conflicts";
  wrapper.findComponent(ChangesTree).vm.$emit("context", { path, section: "conflicts", x: 10, y: 10 });
  await flushPromises();
  const menu = wrapper.findAll('[role="menuitem"]');
  const labels = menu.map((item) => item.text());
  expect(labels).toContain("commitTw.showDiff");
  expect(labels).not.toContain("commitTw.commitFiles");
  expect(labels).not.toContain("commitTw.rollback");
  expect(labels).not.toContain("actions.stage");
  expect(labels).not.toContain("stash.create");
  await menu.find((item) => item.text() === "actions.resolveConflicts")!.trigger("click");
  expect(runAction).toHaveBeenCalledExactlyOnceWith("Git.ResolveConflicts", expect.objectContaining({
    repoIds: ["repo"],
    source: "context",
    folderPath: "repo",
  }));
});

it("stores Source through the anchored menu; activation and explicit Diff stay separate", async () => {
  await wrapper.findComponent({ name: "CommitDoubleClickMenu" }).vm.$emit("select", false);
  expect(mocks.settings.settings.git.doubleClickOpensDiff).toBe(false);
  mocks.changes.staged = [{ path: "中文 added.txt", indexStatus: "A" }];
  await open("tree", "staged");
  expect(mocks.openStaged).toHaveBeenCalledExactlyOnceWith("中文 added.txt");
  expect(mocks.openFileDiff).not.toHaveBeenCalled();
  await open("tree", "unstaged");
  expect(mocks.openLocal).toHaveBeenCalledExactlyOnceWith("中文 added.txt");
  await open("context", "staged");
  expect(mocks.openFileDiff).toHaveBeenCalledExactlyOnceWith("中文 added.txt", "head", "index");
});

it("only follows a plain selection if Commit's own preview is the visible editor", async () => {
  const tree = wrapper.findComponent(ChangesTree);
  const select = () => tree.vm.$emit("followPreview", "中文 added.txt", "unstaged");
  select();
  expect(mocks.openFileDiff).not.toHaveBeenCalled();
  mocks.layout.activeEditorKind = "diff";
  mocks.diffState.tabs = [{ id: "explicit" }, { id: "preview", commitPreview: true }];
  mocks.diffState.activeId = "explicit";
  select();
  expect(mocks.openFileDiff).not.toHaveBeenCalled();
  mocks.diffState.activeId = "preview";
  select();
  expect(mocks.openFileDiff).toHaveBeenCalledExactlyOnceWith("中文 added.txt", "index", "worktree", { commitPreview: true });
});
