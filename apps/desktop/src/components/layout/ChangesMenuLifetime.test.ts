import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { reactive } from "vue";
import CommitToolWindow from "./CommitToolWindow.vue";
import ChangesTree from "@/features/commit/ChangesTree.vue";
import { terminalDirectoryRequests } from "@/features/terminal/terminalDirectoryRequest";

const mocks = vi.hoisted(() => ({
  ws: {} as any,
  changes: {} as any,
  settings: {} as any,
  files: {} as any,
  conflicts: {} as any,
  layout: {
    commitTwMode: "docked" as string,
    leftOpen: true,
    commitControlsHidden: true,
  },
  confirm: vi.fn(),
  prompt: vi.fn(),
  checkout: vi.fn(),
  deleteNew: vi.fn(),
  refreshTree: vi.fn(),
  toast: vi.fn(),
  open: vi.fn(),
  openStaged: vi.fn(),
  patch: vi.fn(),
  dialog: vi.fn(),
  focusCommitUi: vi.fn(),
  reveal: vi.fn(),
  openDirectory: vi.fn(),
}));
vi.mock("@/features/commit/useAmendTree", () => ({ useAmendTree: () => ({ value: null, __v_isRef: true }) }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.ws }));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => mocks.changes }));
vi.mock("@/stores/logStore", () => ({ useLogStore: () => ({}) }));
vi.mock("@/stores/jobsStore", () => ({ useJobsStore: () => ({}) }));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => ({}) }));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => mocks.settings }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => mocks.layout }));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => ({ refreshOpState: vi.fn() }) }));
vi.mock("@/stores/syncStore", () => ({ useSyncStore: () => ({ updating: false }) }));
vi.mock("@/stores/stashShelfStore", () => ({ useStashShelfStore: () => ({}) }));
vi.mock("@/stores/fileViewerStore", () => ({ useFileViewerStore: () => mocks.files }));
vi.mock("@/stores/fileTreeStore", () => ({
  useFileTreeStore: () => ({ refreshExpanded: mocks.refreshTree }),
}));
vi.mock("@/stores/conflictsStore", () => ({ useConflictsStore: () => mocks.conflicts }));
vi.mock("@/stores/historyStore", () => ({ useHistoryStore: () => ({}) }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({}) }));
vi.mock("@/features/commit/focusCommitUi", () => ({ focusCommitUi: mocks.focusCommitUi }));
vi.mock("@/composables/useToast", () => ({ toast: mocks.toast }));
vi.mock("@/composables/useConfirm", () => ({
  confirmDialog: mocks.confirm,
  promptDialog: mocks.prompt,
}));
vi.mock("@/composables/useDialog", () => ({ openDialog: mocks.dialog }));
vi.mock("@/lib/backend", () => ({
  getBackend: () => ({ checkoutPathFromRev: mocks.checkout, rollbackNewFile: mocks.deleteNew }),
}));
vi.mock("@/actions", () => ({ runAction: mocks.patch }));
vi.mock("@/lib/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/utils")>()),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: mocks.reveal }));
vi.mock("@/lib/backend/bindings", () => ({
  commands: { workspaceOpenDirectory: mocks.openDirectory },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
let wrapper: ReturnType<typeof shallowMount>;
beforeEach(() => {
  vi.resetAllMocks();
  terminalDirectoryRequests.value = [];
  mocks.ws = reactive({
    repoPath: "A",
    repoId: "A",
    toplevel: "A",
    folderPath: "A",
    isRepo: true,
    generation: 1,
    navigationToken() {
      return this.generation;
    },
  });
  mocks.layout = {
    commitTwMode: "docked",
    leftOpen: true,
    commitControlsHidden: true,
  };
  mocks.changes = reactive({
    stagingMode: true,
    loading: false,
    error: null,
    selectedPaths: ["first.txt", "second.txt"],
    selectedSection: "staged",
    staged: [{ path: "first.txt" }, { path: "second.txt" }],
    unstaged: [],
    unversioned: [],
    ignored: [],
    changelists: { lists: [] },
    checkedPaths: [],
    pathsForSection: vi.fn(() => ["first.txt", "second.txt"]),
    refresh: vi.fn(),
    stage: vi.fn(),
    unstage: vi.fn(),
    add: vi.fn(),
    setChecked: vi.fn(),
    rmCached: vi.fn(),
    createChangelist: vi.fn(),
    moveToChangelist: vi.fn(),
  });
  mocks.settings = reactive({
    settings: { stagingMode: true, git: { changesListMode: "tree" } },
    emptySettings: () => ({ stagingMode: true, git: { changesListMode: "tree" } }),
    save: vi.fn(async (next: unknown) => {
      mocks.settings.settings = next;
    }),
  });
  mocks.confirm.mockResolvedValue(true);
  mocks.files = reactive({
    open: mocks.open,
    openStaged: mocks.openStaged,
    tabs: [],
    fileMutationPending: false,
    affectedByFiles: (_root: string, paths: string[]) =>
      mocks.files.tabs.filter((tab: any) => paths.includes(tab.path)),
    closeTab: (id: string) => {
      mocks.files.tabs = mocks.files.tabs.filter((tab: any) => tab.id !== id);
    },
  });
  mocks.conflicts = reactive({ busy: false, mergeTabs: [] });
  wrapper = shallowMount(CommitToolWindow, {
    global: {
      stubs: {
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        Tip: { template: "<div><slot /></div>" },
        Button: { template: "<button><slot /></button>" },
        ContextMenuSurface: {
          props: ["open"],
          template: '<div data-menu v-if="open"><slot /></div>',
        },
      },
    },
  });
});
afterEach(() => wrapper.unmount());
async function openMenu() {
  wrapper.findComponent(ChangesTree).vm.$emit("context", {
    path: "first.txt",
    section: mocks.changes.selectedSection,
    x: 10,
    y: 10,
  });
  await flushPromises();
}
async function click(label: string) {
  await wrapper
    .findAll("button")
    .find((b) => b.text() === label)!
    .trigger("click");
  await flushPromises();
}

it("opens the actually clicked file location when multiple files are selected", async () => {
  mocks.ws.repoPath = "C:/repo";
  mocks.changes.selectedPaths = ["first/a.txt", "second/O'Brien & $x.txt"];
  wrapper.findComponent(ChangesTree).vm.$emit("context", {
    path: "second/O'Brien & $x.txt",
    section: "staged",
    x: 10,
    y: 10,
  });
  await flushPromises();
  await click("commitTw.openExplorer");
  expect(mocks.reveal).toHaveBeenCalledWith("C:/repo/second/O'Brien & $x.txt");
  wrapper.findComponent(ChangesTree).vm.$emit("context", {
    path: "second/O'Brien & $x.txt",
    section: "staged",
    x: 10,
    y: 10,
  });
  await flushPromises();
  await click("commitTw.openTerminal");
  expect(terminalDirectoryRequests.value[0]?.cwd).toBe("C:/repo/second");
  expect(mocks.layout).toMatchObject({ bottomOpen: true, activeBottomTab: "terminal" });
  mocks.ws.generation++;
  expect(terminalDirectoryRequests.value[0]?.current()).toBe(false);
});

it("offers directory location and copy actions without file mutations", async () => {
  mocks.ws.repoPath = "C:/repo";
  mocks.changes.stagingMode = false;
  const context = {
    path: "src/nested",
    directory: true,
    section: "changelist:default",
    x: 10,
    y: 10,
  };
  wrapper.findComponent(ChangesTree).vm.$emit("context", context);
  await flushPromises();
  expect(
    wrapper
      .get("[data-menu]")
      .findAll("button")
      .map((button) => button.text()),
  ).toEqual([
    "commitTw.openExplorer",
    "commitTw.openTerminal",
    "commitTw.copyPath",
    "commitTw.copyRelativePath",
    "actions.refreshStatus",
  ]);
  await click("commitTw.openExplorer");
  expect(mocks.openDirectory).toHaveBeenCalledWith("C:/repo/src/nested");
  wrapper.findComponent(ChangesTree).vm.$emit("context", context);
  await flushPromises();
  await click("commitTw.openTerminal");
  expect(terminalDirectoryRequests.value[0]?.cwd).toBe("C:/repo/src/nested");
});

it.each(["repository", "navigation", "selection", "section"])(
  "closes an open menu after %s changes",
  async (kind) => {
    await openMenu();
    expect(wrapper.find("[data-menu]").exists()).toBe(true);
    if (kind === "repository") mocks.ws.repoPath = "B";
    if (kind === "navigation") mocks.ws.generation++;
    if (kind === "selection") mocks.changes.selectedPaths.splice(0, 1, "other.txt");
    if (kind === "section") mocks.changes.selectedSection = "unstaged";
    await flushPromises();
    expect(wrapper.find("[data-menu]").exists()).toBe(false);
  },
);

it.each(["navigation", "roundtrip", "unmount"])(
  "cancels confirmed rollback after %s invalidates its source",
  async (kind) => {
    const answer = deferred<{ paths: string[] } | null>();
    mocks.dialog.mockReturnValue(answer.promise);
    await openMenu();
    await click("commitTw.rollback");
    if (kind === "navigation") mocks.ws.generation++;
    if (kind === "roundtrip") {
      mocks.ws.repoPath = "B";
      mocks.ws.repoPath = "A";
    }
    if (kind === "unmount") wrapper.unmount();
    answer.resolve({ paths: ["first.txt", "second.txt"] });
    await flushPromises();
    expect(mocks.changes.unstage).not.toHaveBeenCalled();
    expect(mocks.checkout).not.toHaveBeenCalled();
  },
);

it("keeps the original files and section through a rollback confirmation", async () => {
  const answer = deferred<{ paths: string[] } | null>();
  mocks.dialog.mockReturnValue(answer.promise);
  await openMenu();
  await click("commitTw.rollback");
  mocks.changes.selectedPaths.splice(0, 2, "other.txt");
  mocks.changes.selectedSection = "unstaged";
  answer.resolve({ paths: ["first.txt", "second.txt"] });
  await flushPromises();
  expect(mocks.changes.unstage).toHaveBeenCalledWith(["first.txt", "second.txt"]);
  expect(mocks.checkout.mock.calls.map(([arg]) => arg)).toEqual([
    { repoId: "A", path: "A", rev: "HEAD", filePath: "first.txt" },
    { repoId: "A", path: "A", rev: "HEAD", filePath: "second.txt" },
  ]);
});

it.each(["unstage", "checkout"])("stops rollback after navigation during %s", async (step) => {
  const pending = deferred<void>();
  if (step === "unstage") mocks.changes.unstage.mockReturnValue(pending.promise);
  else mocks.checkout.mockReturnValueOnce(pending.promise);
  mocks.dialog.mockResolvedValue({ paths: ["first.txt", "second.txt"] });
  await openMenu();
  await click("commitTw.rollback");
  mocks.ws.repoPath = "B";
  mocks.ws.repoId = "B";
  pending.resolve();
  await flushPromises();
  expect(mocks.checkout).toHaveBeenCalledTimes(step === "checkout" ? 1 : 0);
  expect(mocks.toast).not.toHaveBeenCalled();
});

it.each(["dirty", "saving", "loading", "file operation", "merge"])(
  "rejects rollback before unstaging when selected editors have %s work",
  async (kind) => {
    mocks.files.tabs = [
      {
        id: "first",
        path: "first.txt",
        text: "keep",
        editable: true,
        dirty: kind === "dirty",
        saving: kind === "saving",
        loading: kind === "loading",
      },
    ];
    mocks.files.fileMutationPending = kind === "file operation";
    if (kind === "merge") mocks.conflicts.mergeTabs = [{ path: "first.txt" }];
    mocks.dialog.mockResolvedValue({ paths: ["first.txt", "second.txt"] });
    await openMenu();
    await click("commitTw.rollback");
    expect(mocks.changes.unstage).not.toHaveBeenCalled();
    expect(mocks.checkout).not.toHaveBeenCalled();
    expect(mocks.files.tabs[0]?.text).toBe("keep");
    expect(mocks.toast).toHaveBeenCalled();
    expect(mocks.files.fileMutationPending).toBe(kind === "file operation");
  },
);

it("retains failed rollback buffers, closes successful ones, and releases the shared write lock", async () => {
  mocks.files.tabs = ["first.txt", "second.txt"].map((path) => ({
    id: path,
    path,
    text: path,
    editable: true,
    dirty: false,
  }));
  const second = mocks.files.tabs[1];
  const pending = deferred<null>();
  mocks.checkout.mockResolvedValueOnce(null).mockReturnValueOnce(pending.promise);
  mocks.dialog.mockResolvedValue({ paths: ["first.txt", "second.txt"] });
  await openMenu();
  await click("commitTw.rollback");
  expect(mocks.files.fileMutationPending).toBe(true);
  expect(mocks.files.tabs).toEqual([second]);
  expect(second.restorePending).toBe(true);
  pending.reject(new Error("second file locked"));
  await flushPromises();
  expect(mocks.files.fileMutationPending).toBe(false);
  expect(second.editable).toBe(true);
  expect(second.restorePending).toBe(false);
  expect(second.text).toBe("second.txt");
  expect(mocks.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "second file locked" }),
  );
});

function newFile(path: string, indexStatus = "A", worktreeStatus = ".") {
  return {
    path,
    indexStatus,
    worktreeStatus,
    kind: indexStatus === "?" ? "untracked" : "added",
    origPath: null,
  };
}

it.each([true, false])(
  "requires deletion confirmation before any mixed rollback writes (staging=%s)",
  async (staging) => {
    mocks.changes.stagingMode = staging;
    mocks.changes.selectedSection = staging ? "staged" : "changelist:default";
    mocks.changes.staged = [newFile("first.txt"), { path: "second.txt", indexStatus: "M" }];
    mocks.dialog.mockResolvedValue({ paths: ["first.txt", "second.txt"] });
    const answer = deferred<boolean>();
    mocks.confirm.mockReturnValue(answer.promise);
    await openMenu();
    await click("commitTw.rollback");
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "commitTw.rollbackNewFilesConfirm",
        confirmLabel: "commitTw.rollbackContinue",
        destructive: true,
      }),
    );
    expect(mocks.changes.unstage).not.toHaveBeenCalled();
    expect(mocks.checkout).not.toHaveBeenCalled();
    expect(mocks.deleteNew).not.toHaveBeenCalled();
    answer.resolve(false);
    await flushPromises();
    expect(mocks.changes.unstage).not.toHaveBeenCalled();
    expect(mocks.checkout).not.toHaveBeenCalled();
    expect(mocks.deleteNew).not.toHaveBeenCalled();
  },
);

it.each([true, false])(
  "continues by deleting new files and restoring existing files (staging=%s)",
  async (staging) => {
    mocks.changes.stagingMode = staging;
    mocks.changes.selectedSection = staging ? "staged" : "changelist:default";
    mocks.changes.staged = [newFile("first.txt"), { path: "second.txt", indexStatus: "M" }];
    mocks.dialog.mockResolvedValue({ paths: ["first.txt", "second.txt", "first.txt"] });
    await openMenu();
    await click("commitTw.rollback");
    expect(mocks.deleteNew).toHaveBeenCalledExactlyOnceWith({
      repoId: "A",
      path: "A",
      filePath: "first.txt",
    });
    expect(mocks.checkout).toHaveBeenCalledExactlyOnceWith({
      repoId: "A",
      path: "A",
      rev: "HEAD",
      filePath: "second.txt",
    });
    if (staging) expect(mocks.changes.unstage).toHaveBeenCalledExactlyOnceWith(["second.txt"]);
    else expect(mocks.changes.unstage).not.toHaveBeenCalled();
    expect(mocks.refreshTree).toHaveBeenCalledOnce();
    expect(mocks.files.fileMutationPending).toBe(false);
  },
);

it.each([
  ["?", "?"],
  ["A", "M"],
  ["A", "D"],
  [".", "A"],
])(
  "deletes confirmed new files with status %s%s without a HEAD checkout",
  async (index, worktree) => {
    const file = newFile("first.txt", index, worktree);
    mocks.changes.staged = index === "A" ? [file] : [];
    mocks.changes.unstaged = index === "." ? [file] : [];
    mocks.changes.unversioned = index === "?" ? [file] : [];
    mocks.changes.selectedPaths = ["first.txt"];
    mocks.changes.selectedSection = index === "?" ? "unversioned" : "unstaged";
    mocks.dialog.mockResolvedValue({ paths: ["first.txt"] });
    await openMenu();
    await click("commitTw.rollback");
    expect(mocks.confirm).toHaveBeenCalledOnce();
    expect(mocks.deleteNew).toHaveBeenCalledOnce();
    expect(mocks.checkout).not.toHaveBeenCalled();
    expect(mocks.changes.unstage).not.toHaveBeenCalled();
  },
);

it.each(["navigation", "roundtrip", "unmount", "draft"])(
  "preserves files when %s happens during the deletion confirmation",
  async (reason) => {
    mocks.changes.staged = [newFile("first.txt")];
    mocks.dialog.mockResolvedValue({ paths: ["first.txt"] });
    const answer = deferred<boolean>();
    mocks.confirm.mockReturnValue(answer.promise);
    await openMenu();
    await click("commitTw.rollback");
    if (reason === "navigation") mocks.ws.generation++;
    if (reason === "roundtrip") {
      mocks.ws.repoPath = "B";
      mocks.ws.repoPath = "A";
    }
    if (reason === "unmount") wrapper.unmount();
    if (reason === "draft") mocks.files.tabs = [{ id: "draft", path: "first.txt", dirty: true }];
    answer.resolve(true);
    await flushPromises();
    expect(mocks.deleteNew).not.toHaveBeenCalled();
    expect(mocks.checkout).not.toHaveBeenCalled();
    expect(mocks.changes.unstage).not.toHaveBeenCalled();
  },
);

it("only deletes the files selected in the dialog even if the selection changes during confirmation", async () => {
  mocks.changes.staged = [newFile("first.txt"), newFile("second.txt")];
  mocks.dialog.mockResolvedValue({ paths: ["second.txt"] });
  const answer = deferred<boolean>();
  mocks.confirm.mockReturnValue(answer.promise);
  await openMenu();
  await click("commitTw.rollback");
  mocks.changes.selectedPaths = ["first.txt"];
  answer.resolve(true);
  await flushPromises();
  expect(mocks.deleteNew).toHaveBeenCalledExactlyOnceWith({
    repoId: "A",
    path: "A",
    filePath: "second.txt",
  });
});

it("keeps a failed deletion buffer and refreshes partial rollback results", async () => {
  mocks.changes.staged = [newFile("first.txt"), newFile("second.txt")];
  mocks.files.tabs = ["first.txt", "second.txt"].map((path) => ({
    id: path,
    path,
    text: "keep",
    dirty: false,
  }));
  mocks.dialog.mockResolvedValue({ paths: ["first.txt", "second.txt"] });
  mocks.deleteNew.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("index locked"));
  await openMenu();
  mocks.changes.refresh.mockClear();
  await click("commitTw.rollback");
  expect(mocks.files.tabs.map((tab: any) => tab.path)).toEqual(["second.txt"]);
  expect(mocks.files.fileMutationPending).toBe(false);
  expect(mocks.changes.refresh).toHaveBeenCalledOnce();
  expect(mocks.refreshTree).toHaveBeenCalledOnce();
  expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "index locked" }));
  expect(mocks.toast).not.toHaveBeenCalledWith(
    expect.objectContaining({ title: "commitTw.rollbackDone" }),
  );
});

it("does not ask to delete new files that were deselected", async () => {
  mocks.changes.staged = [newFile("first.txt"), { path: "second.txt", indexStatus: "M" }];
  mocks.dialog.mockResolvedValue({ paths: ["second.txt"] });
  await openMenu();
  await click("commitTw.rollback");
  expect(mocks.confirm).not.toHaveBeenCalled();
  expect(mocks.deleteNew).not.toHaveBeenCalled();
  expect(mocks.checkout).toHaveBeenCalledOnce();
});

it("cancels untracking when its confirmation is dismissed", async () => {
  mocks.dialog.mockResolvedValue(null);
  await openMenu();
  await click("commitTw.untrack");
  expect(mocks.changes.rmCached).not.toHaveBeenCalled();
});

it("does not untrack files after its confirmation outlives the repository", async () => {
  const answer = deferred<{ addToGitignore: boolean }>();
  mocks.dialog.mockReturnValue(answer.promise);
  await openMenu();
  await click("commitTw.untrack");
  mocks.ws.generation++;
  answer.resolve({ addToGitignore: true });
  await flushPromises();
  expect(mocks.changes.rmCached).not.toHaveBeenCalled();
});

it.each([true, false])(
  "honors explicit untracking with addToGitignore=%s",
  async (addToGitignore) => {
    mocks.dialog.mockResolvedValue({ addToGitignore });
    await openMenu();
    await click("commitTw.untrack");
    expect(mocks.changes.rmCached).toHaveBeenCalledWith(
      ["first.txt", "second.txt"],
      addToGitignore,
    );
  },
);

it("opens the index editor from the staged file menu", async () => {
  await openMenu();
  await click("editor.openStagedVersion");
  expect(mocks.openStaged).toHaveBeenCalledWith("first.txt");
  expect(mocks.open).not.toHaveBeenCalled();
});

it("ignores an already queued staged-menu click after navigation", async () => {
  await openMenu();
  const button = wrapper.findAll("button").find((b) => b.text() === "editor.openStagedVersion")!;
  mocks.ws.generation++;
  await button.trigger("click");
  expect(mocks.openStaged).not.toHaveBeenCalled();
  expect(mocks.open).not.toHaveBeenCalled();
});

it("closes when a status refresh removes the menu's files from their section", async () => {
  mocks.changes.pathsForSection = vi.fn().mockReturnValue([]);
  await openMenu();
  mocks.changes.snapshot = { files: [] };
  await flushPromises();
  expect(wrapper.find("[data-menu]").exists()).toBe(false);
});

it("Commit Files… stages unstaged paths then focuses the commit UI", async () => {
  mocks.changes.selectedSection = "unstaged";
  mocks.changes.selectedPaths = ["first.txt"];
  await openMenu();
  await click("commitTw.commitFiles");
  expect(mocks.changes.stage).toHaveBeenCalledWith(["first.txt"]);
  expect(mocks.changes.setChecked).not.toHaveBeenCalled();
  expect(mocks.focusCommitUi).toHaveBeenCalledOnce();
});

it("Commit Files… opens the same dialog in changelist mode without changing panel state", async () => {
  mocks.dialog.mockResolvedValue({ paths: ["first.txt", "second.txt"] });
  mocks.changes.stagingMode = false;
  mocks.changes.selectedSection = "changelist:default";
  mocks.changes.selectedPaths = ["first.txt", "second.txt"];
  await openMenu();
  await click("commitTw.commitFiles");
  expect(mocks.dialog.mock.calls[0]?.[1]).toEqual({
    initialPaths: ["first.txt", "second.txt"],
    section: "changelist:default",
  });
  expect(mocks.changes.setChecked).not.toHaveBeenCalled();
  expect(mocks.changes.stage).not.toHaveBeenCalled();
  expect(mocks.focusCommitUi).not.toHaveBeenCalled();
});

it("Commit Files… does not stage already-staged paths", async () => {
  mocks.dialog.mockResolvedValue({ paths: ["first.txt", "second.txt"] });
  await openMenu();
  await click("commitTw.commitFiles");
  expect(mocks.changes.stage).not.toHaveBeenCalled();
  expect(mocks.changes.add).not.toHaveBeenCalled();
  expect(mocks.focusCommitUi).not.toHaveBeenCalled();
});

it("Commit Files… stops after navigation invalidates staging", async () => {
  const pending = deferred<void>();
  mocks.changes.stage.mockReturnValue(pending.promise);
  mocks.changes.selectedSection = "unstaged";
  mocks.changes.selectedPaths = ["first.txt"];
  await openMenu();
  await click("commitTw.commitFiles");
  mocks.ws.generation++;
  pending.resolve();
  await flushPromises();
  expect(mocks.focusCommitUi).not.toHaveBeenCalled();
});

it("Commit Files… keeps the captured selection in the dialog and does not stage after it closes", async () => {
  const answer = deferred<{ paths: string[] }>();
  mocks.dialog.mockReturnValue(answer.promise);
  mocks.changes.stagingMode = false;
  mocks.changes.selectedSection = "changelist:default";
  await openMenu();
  await click("commitTw.commitFiles");
  expect(mocks.dialog.mock.calls[0]?.[1]).toEqual({
    initialPaths: ["first.txt", "second.txt"],
    section: "changelist:default",
  });
  mocks.changes.selectedPaths = ["unrelated.txt"];
  mocks.changes.pathsForSection.mockReturnValue(["second.txt", "unrelated.txt"]);
  answer.resolve({ paths: ["first.txt", "second.txt", "unrelated.txt", "second.txt"] });
  await flushPromises();
  expect(mocks.changes.setChecked).not.toHaveBeenCalled();
  expect(mocks.focusCommitUi).not.toHaveBeenCalled();
});

it.each(["cancel", "empty", "navigation", "mode"])(
  "Commit Files… aborts without staging or focusing on %s",
  async (kind) => {
    const answer = deferred<{ paths: string[] } | null>();
    mocks.dialog.mockReturnValue(answer.promise);
    mocks.changes.selectedSection = "unstaged";
    await openMenu();
    await click("commitTw.commitFiles");
    if (kind === "navigation") mocks.ws.generation++;
    if (kind === "mode") mocks.changes.stagingMode = false;
    answer.resolve(kind === "cancel" ? null : { paths: kind === "empty" ? [] : ["second.txt"] });
    await flushPromises();
    expect(mocks.changes.stage).not.toHaveBeenCalled();
    expect(mocks.changes.add).not.toHaveBeenCalled();
    expect(mocks.changes.setChecked).not.toHaveBeenCalled();
    expect(mocks.focusCommitUi).not.toHaveBeenCalled();
  },
);

it("Commit Files… leaves staging to the dialog's explicit commit action", async () => {
  mocks.changes.selectedSection = "unstaged";
  mocks.dialog.mockResolvedValue({ paths: ["second.txt"] });
  await openMenu();
  await click("commitTw.commitFiles");
  expect(mocks.changes.stage).not.toHaveBeenCalled();
  expect(mocks.changes.unstage).not.toHaveBeenCalled();
  expect(mocks.focusCommitUi).not.toHaveBeenCalled();
});
