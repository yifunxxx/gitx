vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { createPinia, disposePinia, setActivePinia, type Pinia } from "pinia";
import { reactive } from "vue";
import { useDiffStore, type DiffTab } from "@/stores/diffStore";
import { useChangesStore } from "@/stores/changesStore";
import { useFileViewerStore } from "@/stores/fileViewerStore";
import type { DiffFileResult } from "@/lib/backend";
import DiffViewer from "./DiffViewer.vue";
import CodeMirrorDiff from "./CodeMirrorDiff.vue";
import type { HunkAction } from "./hunkActions";

const mocks = vi.hoisted(() => ({
  workspace: {} as any,
  layout: {} as any,
  confirm: vi.fn(),
  prompt: vi.fn(),
  stageHunks: vi.fn(),
  unstageHunks: vi.fn(),
  revertHunks: vi.fn(),
  stageLines: vi.fn(),
  diffFile: vi.fn(),
  statusGet: vi.fn(),
  refresh: vi.fn(),
  toast: vi.fn(),
  settings: {} as any,
  openDialog: vi.fn(),
  changelistMoveHunks: vi.fn(),
  changelistList: vi.fn(),
}));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/stores/conflictsStore", () => ({ useConflictsStore: () => ({ busy: false, mergeTabs: [] }) }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => mocks.layout }));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => mocks.settings }));
vi.mock("@/composables/useDialog", () => ({
  openDialog: mocks.openDialog,
  closeDialog: vi.fn(),
  useDialogState: () => ({ value: null }),
}));
vi.mock("@/composables/useConfirm", () => ({
  confirmDialog: mocks.confirm,
  promptDialog: mocks.prompt,
}));
vi.mock("@/composables/useToast", () => ({ toast: mocks.toast }));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks }));

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const result = (): DiffFileResult => ({
  path: "file.txt",
  leftLabel: "Staged",
  rightLabel: "Local",
  leftText: "old\n",
  rightText: "new\n",
  binary: false,
  tooLarge: false,
  encoding: "utf-8",
  eolMismatch: false,
  hunks: [
    {
      index: 0,
      header: "@@ -1,1 +1,1 @@",
      oldStart: 1,
      oldLines: 1,
      newStart: 1,
      newLines: 1,
      lines: ["-old", "+new"],
    },
  ],
});
let pinia: Pinia, diffs: ReturnType<typeof useDiffStore>;
let wrapper: ReturnType<typeof shallowMount>;
beforeEach(async () => {
  vi.resetAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
  mocks.workspace = reactive({
    repoId: "A",
    repoPath: "C:/A",
    token: 0,
    isRepo: true,
    setBranch: vi.fn(),
    navigationToken() {
      return this.token;
    },
  });
  mocks.layout = reactive({ activeEditorKind: "diff", bottomOpen: false, bottomMaximized: false });
  mocks.settings = reactive({
    settings: { stagingMode: true, git: { allowPerHunkChangelists: true } },
  });
  mocks.diffFile.mockImplementation(async () => result());
  mocks.confirm.mockResolvedValue(true);
  mocks.statusGet.mockResolvedValue({ repoId: "A", version: 1, files: [], branch: null });
  mocks.changelistList.mockResolvedValue({
    lists: [{ id: "default", name: "Changes", active: true }],
    assignments: [],
  });
  const changes = useChangesStore();
  const realRefresh = changes.refresh;
  mocks.refresh.mockImplementation(() => realRefresh());
  vi.spyOn(changes, "refresh").mockImplementation(mocks.refresh);
  diffs = useDiffStore();
  await diffs.openFileDiff("file.txt");
  wrapper = shallowMount(DiffViewer, {
    props: { tabId: diffs.activeId! },
    global: {
      stubs: {
        Tip: { template: "<div><slot /></div>" },
        Button: { template: "<button><slot /></button>" },
      },
    },
  });
  await flushPromises();
  mocks.diffFile.mockClear();
});
afterEach(() => {
  wrapper.unmount();
  disposePinia(pinia);
});
function pane() {
  return wrapper.findAllComponents(CodeMirrorDiff).find((p) => p.props("side") !== "left")!;
}
function patch(value: Partial<DiffTab>) {
  diffs.tabs = diffs.tabs.map((tab) => ({ ...tab, ...value }));
}
async function act(action: HunkAction, index = 0) {
  pane().vm.$emit("hunkAction", index, action);
  await flushPromises();
}
function review() {
  return wrapper.findAll("button").find((button) => button.text() === "diff.refreshHunks")!;
}

it("reports the real ChangesStore's caught status failure and retries only reads", async () => {
  mocks.statusGet.mockRejectedValueOnce(new Error("status IPC failed"));
  await act("stage");
  expect(useChangesStore().error).toBe("status IPC failed");
  expect(wrapper.text()).toContain("diff.hunkRefreshFailed");
  expect(mocks.toast).not.toHaveBeenCalled();
  await review().trigger("click");
  await flushPromises();
  expect(useChangesStore().error).toBeNull();
  expect(mocks.stageHunks).toHaveBeenCalledOnce();
  expect(mocks.statusGet).toHaveBeenCalledTimes(2);
});

it.each(["stage", "unstage", "revert"] as const)(
  "%s sends the exact preview and refreshes the real store without opening another tab",
  async (action) => {
    if (action === "unstage") patch({ left: "head", right: "index" });
    await flushPromises();
    const expected = diffs.tabs[0]!.result!.hunks;
    await act(action);
    const method =
      action === "stage"
        ? mocks.stageHunks
        : action === "unstage"
          ? mocks.unstageHunks
          : mocks.revertHunks;
    expect(method).toHaveBeenCalledExactlyOnceWith({
      repoId: "A",
      path: "C:/A",
      filePath: "file.txt",
      hunkIndexes: [0],
      expectedHunks: expected,
    });
    expect(method.mock.calls[0]![0].expectedHunks).not.toBe(expected);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.diffFile).toHaveBeenCalledOnce();
    expect(diffs.tabs).toHaveLength(1);
    expect(mocks.toast).toHaveBeenCalledWith({ title: "diff.hunkApplied" });
  },
);

it("rolls back directly without opening the assignment or confirmation dialogs", async () => {
  await act("revert");
  expect(mocks.revertHunks).toHaveBeenCalledOnce();
  expect(mocks.confirm).not.toHaveBeenCalled();
  expect(mocks.openDialog).not.toHaveBeenCalled();
});

it("blocks diff rollback when the same file has an unsaved editor draft", async () => {
  useFileViewerStore().tabs.push({ id: "file:file.txt", path: "file.txt", title: "file.txt",
    text: "draft", baseline: "new\n", hunks: [], dirty: true, editable: true, loading: false, saving: false, loadGeneration: 1 });
  await act("revert");
  expect(mocks.revertHunks).not.toHaveBeenCalled();
  expect(wrapper.text()).toContain("history.restoreDrafts");
});

it.each(["cancel", "navigation", "preview"])("does not delete a whole addition after %s during confirmation", async change => {
  const decision = deferred<boolean>();
  mocks.confirm.mockReturnValue(decision.promise);
  patch({ result: { ...result(), leftText: "", hunks: [{ ...result().hunks[0]!, oldStart: 0, oldLines: 0, lines: ["+new"] }] } });
  await flushPromises();
  await act("revert");
  expect(mocks.confirm).toHaveBeenCalledOnce();
  if (change === "navigation") mocks.workspace.token++;
  if (change === "preview") patch({ result: result() });
  decision.resolve(change !== "cancel");
  await flushPromises();
  expect(mocks.revertHunks).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
});

it("keeps the operation disabled through write and refresh", async () => {
  const write = deferred<void>(), refresh = deferred<void>();
  mocks.revertHunks.mockReturnValue(write.promise);
  mocks.refresh.mockReturnValue(refresh.promise);
  await act("revert");
  await act("stage");
  await act("revert");
  expect(pane().props("hunkBusy")).toBe(true);
  write.resolve();
  await flushPromises();
  expect(pane().props("hunkBusy")).toBe(true);
  refresh.resolve();
  await flushPromises();
  expect(pane().props("hunkBusy")).toBe(false);
  expect(mocks.revertHunks).toHaveBeenCalledOnce();
  expect(mocks.stageHunks).not.toHaveBeenCalled();
});

it.each([true, false])("restores HEAD previews independently of changelist assignment (setting: %s)", async enabled => {
  mocks.settings.settings.stagingMode = false;
  mocks.settings.settings.git.allowPerHunkChangelists = enabled;
  patch({ left: "head" });
  await flushPromises();
  expect(pane().props("hunkControls")!.some(item => item.action === "revert" && !item.disabled)).toBe(true);
  await act("revert");
  expect(mocks.revertHunks).toHaveBeenCalledWith(expect.objectContaining({ revertToHead: true, expectedHunks: result().hunks }));
  expect(mocks.openDialog).not.toHaveBeenCalled();
});

it.each(["repository", "same repository reopen", "tab round trip", "unmount"])(
  "keeps late successful writes out of the current view after %s",
  async (change) => {
    const pending = deferred<void>();
    mocks.stageHunks.mockReturnValue(pending.promise);
    await act("stage");
    if (change === "repository") mocks.workspace.repoPath = "C:/B";
    else if (change === "same repository reopen") mocks.workspace.token++;
    else if (change === "tab round trip") {
      const id = diffs.activeId;
      diffs.activeId = "other";
      diffs.activeId = id;
    } else wrapper.unmount();
    pending.resolve();
    await flushPromises();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.diffFile).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  },
);

it("reports an applied block separately when real reloadTab records an error, then allows a read-only retry", async () => {
  mocks.diffFile.mockRejectedValueOnce(new Error("cannot read diff"));
  await act("stage");
  expect(diffs.tabs[0]!.error).toContain("cannot read diff");
  expect(wrapper.text()).toContain("diff.hunkRefreshFailed");
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(review().attributes("disabled")).toBeUndefined();
  await review().trigger("click");
  await flushPromises();
  expect(diffs.tabs[0]!.error).toBeNull();
  expect(wrapper.text()).not.toContain("diff.hunkRefreshFailed");
  expect(mocks.stageHunks).toHaveBeenCalledOnce();
  expect(mocks.diffFile).toHaveBeenCalledTimes(2);
});

it("still reloads the diff when the changes list refresh fails", async () => {
  mocks.refresh.mockRejectedValueOnce(new Error("status failed"));
  await act("stage");
  expect(mocks.diffFile).toHaveBeenCalledOnce();
  expect(wrapper.text()).toContain("diff.hunkRefreshFailed");
  expect(wrapper.text()).toContain("status failed");
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("allows reviewing after a backend stale-preview rejection without blindly repeating the write", async () => {
  mocks.stageHunks.mockRejectedValueOnce(new Error("diff changed since preview"));
  await act("stage");
  expect(wrapper.text()).toContain("diff.hunkFailed");
  expect(mocks.refresh).not.toHaveBeenCalled();
  await review().trigger("click");
  await flushPromises();
  expect(mocks.stageHunks).toHaveBeenCalledOnce();
  expect(wrapper.text()).not.toContain("diff.hunkFailed");
});

it.each(["whitespace", "historical", "renamed", "binary", "tooLarge", "combined"])(
  "does not expose block actions on %s previews",
  async (kind) => {
    if (kind === "whitespace") patch({ ignoreWhitespace: "trim" });
    else if (kind === "historical") patch({ leftRev: "abcd" });
    else if (kind === "renamed") patch({ leftPath: "before.txt" });
    else if (kind === "combined") patch({ kind: "combined" });
    else patch({ result: { ...result(), [kind]: true } });
    await flushPromises();
    for (const editor of wrapper.findAllComponents(CodeMirrorDiff))
      expect(editor.props("hunkControls") ?? []).toEqual([]);
    expect(mocks.stageHunks).not.toHaveBeenCalled();
  },
);

it("rejects invalid indexes, opposite actions, inactive tabs, loading and failed previews", async () => {
  await act("unstage");
  await act("stage", 99);
  diffs.activeId = "other";
  await act("stage");
  diffs.activeId = diffs.tabs[0]!.id;
  patch({ loading: true });
  await flushPromises();
  await act("stage");
  patch({ loading: false, error: "read error" });
  await flushPromises();
  await act("stage");
  expect(mocks.stageHunks).not.toHaveBeenCalled();
  expect(mocks.unstageHunks).not.toHaveBeenCalled();
});

it("offers pure-deletion blocks in all four layouts and serializes with legacy line staging", async () => {
  const deletion = {
    ...result(),
    rightText: "",
    hunks: [{ ...result().hunks[0]!, newStart: 0, newLines: 0, lines: ["-old"] }],
  };
  patch({ result: deletion, textsLoaded: true });
  for (const unified of [false, true])
    for (const collapseUnchanged of [false, true]) {
      patch({ unified, collapseUnchanged });
      await flushPromises();
      expect(
        pane()
          .props("hunkControls")!
          .map((item) => item.action),
      ).toEqual(["stage", "revert"]);
      expect(pane().props("hunkAnchors")).toHaveLength(1);
    }
  patch({ result: result() });
  await flushPromises();
  const input = deferred<string>();
  mocks.prompt.mockReturnValue(input.promise);
  await wrapper
    .findAll("button")
    .find((button) => button.text() === "diff.stageSelectedLines")!
    .trigger("click");
  await act("stage");
  expect(mocks.stageHunks).not.toHaveBeenCalled();
  input.resolve("1");
  await flushPromises();
  expect(mocks.stageLines).toHaveBeenCalledOnce();
});

async function changelistFixture() {
  mocks.settings.settings.stagingMode = false;
  patch({ left: "head", right: "worktree" });
  useChangesStore().changelists = {
    lists: [
      { id: "default", name: "Changes", comment: "", active: true },
      { id: "other", name: "Feature", comment: "", active: false },
    ],
    assignments: [],
    partialFiles: [
      {
        path: "file.txt",
        contentToken: "token",
        problem: null,
        previewHunks: result().hunks,
        hunks: [
          {
            index: 0,
            listId: "other",
            anchor: {
              before: [],
              after: [],
              changeHash: "hash",
              oldStart: 1,
              oldLines: 1,
              newStart: 1,
              newLines: 1,
            },
          },
        ],
      },
    ],
    warnings: [],
  };
  await flushPromises();
}

it("shows a block owner only for the exact preview, and keeps a disabled owner when the setting is off", async () => {
  await changelistFixture();
  expect(pane().props("hunkControls")![0]!.labels![0]).toBe("Feature");
  patch({ result: { ...result(), hunks: [{ ...result().hunks[0]!, lines: ["-old", "+newer"] }] } });
  await flushPromises();
  expect(pane().props("hunkControls")![0]!.labels![0]).toBe("changelist.reviewRequired");
  mocks.settings.settings.git.allowPerHunkChangelists = false;
  await flushPromises();
  expect(pane().props("hunkControls")![0]!.disabled).toBe(true);
  await act("changelist");
  expect(mocks.openDialog).not.toHaveBeenCalled();
});

it("assigns the exact reviewed block and keeps controls busy through selection and refresh", async () => {
  await changelistFixture();
  const choice = deferred<string>(),
    write = deferred<void>(),
    refresh = deferred<void>();
  mocks.openDialog.mockReturnValue(choice.promise);
  mocks.changelistMoveHunks.mockReturnValue(write.promise);
  mocks.refresh.mockReturnValue(refresh.promise);
  await act("changelist");
  await act("changelist");
  expect(mocks.openDialog).toHaveBeenCalledOnce();
  expect(pane().props("hunkBusy")).toBe(true);
  choice.resolve("other");
  await flushPromises();
  expect(mocks.changelistMoveHunks).toHaveBeenCalledExactlyOnceWith({
    path: "C:/A",
    filePath: "file.txt",
    hunkIndexes: [0],
    expectedHunks: result().hunks,
    targetListId: "other",
  });
  write.resolve();
  await flushPromises();
  expect(pane().props("hunkBusy")).toBe(true);
  refresh.resolve();
  await flushPromises();
  expect(pane().props("hunkBusy")).toBe(false);
});

it.each(["navigation", "preview", "setting", "cancel"])(
  "does not assign after %s during list selection",
  async (change) => {
    await changelistFixture();
    const choice = deferred<string | null>();
    mocks.openDialog.mockReturnValue(choice.promise);
    await act("changelist");
    if (change === "navigation") mocks.workspace.token++;
    if (change === "preview") patch({ result: { ...result(), rightText: "changed" } });
    if (change === "setting") mocks.settings.settings.git.allowPerHunkChangelists = false;
    choice.resolve(change === "cancel" ? null : "other");
    await flushPromises();
    expect(mocks.changelistMoveHunks).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  },
);

it("treats successful assignment followed by read failure as an applied action and retries reads only", async () => {
  await changelistFixture();
  mocks.openDialog.mockResolvedValue("other");
  mocks.changelistList.mockRejectedValueOnce(new Error("metadata read failed"));
  await act("changelist");
  expect(wrapper.text()).toContain("diff.hunkRefreshFailed");
  await review().trigger("click");
  await flushPromises();
  expect(mocks.changelistMoveHunks).toHaveBeenCalledOnce();
  expect(wrapper.text()).not.toContain("diff.hunkRefreshFailed");
});
