import { beforeEach, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { reactive } from "vue";
import { flushPromises } from "@vue/test-utils";
import { useStashShelfStore } from "./stashShelfStore";
import type { ShelfEntry } from "@/lib/backend";

const mocks = vi.hoisted(() => ({
  workspace: { repoPath: "A", isRepo: true, navigationToken: (): number => 0 },
  backend: {
    stashList: vi.fn(),
    shelfList: vi.fn(),
    shelfListDeleted: vi.fn(),
    shelfRestore: vi.fn(),
    shelfCreate: vi.fn(),
    stashCreate: vi.fn(),
    stashApply: vi.fn(),
    stashDrop: vi.fn(),
    stashPop: vi.fn(),
    stashClear: vi.fn(),
    shelfUnshelve: vi.fn(),
    shelfDelete: vi.fn(),
    shelfRename: vi.fn(),
    shelfImport: vi.fn(),
    shelfExport: vi.fn(),
  },
  refresh: vi.fn(),
  conflicts: vi.fn(),
  opState: vi.fn(),
  toast: vi.fn(),
  dialog: vi.fn(),
  confirm: vi.fn(),
  prompt: vi.fn(),
  isTauri: vi.fn(),
  fileOpen: vi.fn(),
  fileSave: vi.fn(),
}));
vi.mock("@/lib/utils", () => ({ isTauri: mocks.isTauri }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.fileOpen, save: mocks.fileSave }));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("./settingsStore", () => ({ useSettingsStore: () => ({}) }));
vi.mock("./changesStore", () => ({ useChangesStore: () => ({ refresh: mocks.refresh }) }));
vi.mock("./conflictsStore", () => ({ useConflictsStore: () => ({ refresh: mocks.conflicts }) }));
vi.mock("./rewriteStore", () => ({ useRewriteStore: () => ({ refreshOpState: mocks.opState }) }));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks.backend }));
vi.mock("@/composables/useToast", () => ({ toast: mocks.toast }));
vi.mock("@/composables/useDialog", () => ({ openDialog: mocks.dialog }));
vi.mock("@/composables/useConfirm", () => ({
  confirmDialog: mocks.confirm,
  promptDialog: mocks.prompt,
}));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
function deferred() {
  let resolve!: (v?: unknown) => void;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
const entry = (sha: string, index: number) => ({
  sha,
  index,
  message: sha,
  time: 1,
  branch: "main",
});
const shelf = (id: string): ShelfEntry => ({
  id, message: id, paths: [`${id}.txt`], createdAt: 1,
  baseSha: "base", sourceChangelist: null, binary: false, system: false,
});
beforeEach(() => {
  vi.resetAllMocks();
  mocks.workspace = reactive({ repoPath: "A", isRepo: true, navigationToken: () => 0 });
  setActivePinia(createPinia());
  mocks.backend.stashList.mockResolvedValue([]);
  mocks.backend.shelfList.mockResolvedValue([]);
  mocks.backend.shelfListDeleted.mockResolvedValue([]);
  mocks.refresh.mockResolvedValue(undefined);
});
it("invalidates lists, selections and a read started during a same-path open when it publishes", async () => {
  const session = reactive({ navigation: 0, applied: 0 });
  Object.assign(mocks.workspace, {
    navigationToken: () => session.navigation,
    appliedOpenToken: () => session.applied,
  });
  const store = useStashShelfStore();
  store.stashes = [entry("old", 0)];
  store.shelves = [shelf("old-shelf")];
  store.deletedShelves = [shelf("deleted")];
  store.selectedStashSha = "old";
  store.selectedShelfId = "old-shelf";
  session.navigation++;
  const delayed = deferred();
  mocks.backend.stashList.mockReturnValueOnce(delayed.promise);
  const pending = store.refresh();
  expect(store.stashes).toHaveLength(1);
  session.applied = session.navigation;
  expect(store.stashes).toEqual([]);
  expect(store.shelves).toEqual([]);
  expect(store.deletedShelves).toEqual([]);
  expect(store.selectedStashSha).toBeNull();
  expect(store.selectedShelfId).toBeNull();
  expect(store.loading).toBe(false);
  delayed.resolve([entry("stale", 0)]);
  await pending;
  expect(store.stashes).toEqual([]);
});

it("opens one selection dialog with a fixed repository and never applies on cancellation", async () => {
  const store = useStashShelfStore(); store.shelves = [shelf('saved')];
  const pending = deferred(); mocks.dialog.mockReturnValue(pending.promise);
  const opening = store.promptUnshelve('saved', true);
  expect(await store.promptUnshelve('saved')).toBe(false);
  expect(mocks.dialog).toHaveBeenCalledExactlyOnceWith(expect.anything(), { path: 'A', id: 'saved', removeApplied: true, navigation: 0 });
  pending.resolve(null); await opening;
  expect(mocks.backend.shelfUnshelve).not.toHaveBeenCalled();
  mocks.dialog.mockResolvedValue(true); expect(await store.promptUnshelve('saved')).toBe(true);
  expect(await store.promptUnshelve('missing')).toBe(false);
});

it("deduplicates selected paths, rejects empty selection, and preserves structured partial results", async () => {
  const store = useStashShelfStore();
  expect(await store.unshelveSelected('saved', [], true)).toEqual({ ok: false, result: null });
  expect(mocks.backend.shelfUnshelve).not.toHaveBeenCalled();
  const result = { applied: ['one.txt'], failed: ['two.txt'] }; mocks.backend.shelfUnshelve.mockResolvedValue(result);
  expect(await store.unshelveSelected('saved', ['one.txt', 'two.txt', 'one.txt'], true)).toEqual({ ok: false, result });
  expect(mocks.backend.shelfUnshelve).toHaveBeenCalledExactlyOnceWith({ path: 'A', id: 'saved', paths: ['one.txt', 'two.txt'], removeApplied: true });
  expect(store.error).toBe('shelf.applyPartial'); expect(mocks.conflicts).toHaveBeenCalledOnce();
});

it("keeps selected-path calls guarded and suppresses old failures after same-path navigation", async () => {
  const store = useStashShelfStore(); const pending = deferred();
  let navigation = 0; mocks.workspace.navigationToken = () => navigation;
  mocks.backend.shelfUnshelve.mockReturnValue(pending.promise);
  const applying = store.unshelveSelected('saved', ['one.txt']);
  expect(await store.unshelveSelected('saved', ['two.txt'])).toEqual({ ok: false, result: null });
  navigation++; pending.resolve({ applied: [], failed: ['one.txt'] });
  expect((await applying).ok).toBe(false);
  expect(mocks.backend.shelfUnshelve).toHaveBeenCalledOnce(); expect(mocks.toast).not.toHaveBeenCalled();
  expect(store.error).toBeNull(); expect(store.busy).toBe(false);
});

it("exports the chosen Shelf without refreshing or applying working changes", async () => {
  const store = useStashShelfStore();
  store.shelves = [shelf("first"), shelf("second")];
  store.selectedShelfId = "first";
  mocks.isTauri.mockReturnValue(true);
  const dialog = deferred();
  mocks.fileSave.mockReturnValue(dialog.promise);
  const pending = store.promptExportShelf("first");
  await flushPromises();
  expect(store.busy).toBe(true);
  expect(await store.promptExportShelf("second")).toBe(false);
  expect(await store.unshelve("first")).toBe(false);
  expect(mocks.fileSave).toHaveBeenCalledExactlyOnceWith({
    title: "shelf.exportPatch", defaultPath: "shelf-first.patch",
    filters: [{ name: "shelf.patchFiles", extensions: ["patch", "diff"] }],
  });
  store.selectedShelfId = "second";
  dialog.resolve("C:/exports/中文.patch");
  expect(await pending).toBe(true);
  expect(mocks.backend.shelfExport).toHaveBeenCalledExactlyOnceWith({ path: "A", id: "first", output: "C:/exports/中文.patch" });
  expect(mocks.backend.shelfUnshelve).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
  expect(mocks.backend.shelfList).not.toHaveBeenCalled();
  expect(store.selectedShelfId).toBe("second");
  expect(mocks.toast).toHaveBeenCalledExactlyOnceWith({ title: "shelf.exported" });
  expect(store.busy).toBe(false);
});

it.each(["cancel", "navigate", "repository", "removed"])("abandons Shelf export on %s while choosing a file", async (reason) => {
  const store = useStashShelfStore();
  store.shelves = [shelf("saved")];
  let navigation = 0;
  mocks.workspace.navigationToken = () => navigation;
  mocks.isTauri.mockReturnValue(true);
  const dialog = deferred();
  mocks.fileSave.mockReturnValue(dialog.promise);
  const pending = store.promptExportShelf("saved");
  await flushPromises();
  if (reason === "navigate") navigation++;
  if (reason === "repository") { mocks.workspace.repoPath = "B"; mocks.workspace.repoPath = "A"; }
  if (reason === "removed") store.shelves = [];
  dialog.resolve(reason === "cancel" ? null : "C:/export.patch");
  expect(await pending).toBe(false);
  expect(mocks.backend.shelfExport).not.toHaveBeenCalled();
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(store.busy).toBe(false);
});

it("handles picker and write failures without refreshing working changes", async () => {
  const store = useStashShelfStore();
  store.shelves = [shelf("saved")];
  mocks.isTauri.mockReturnValue(true);
  mocks.fileSave.mockRejectedValueOnce(new Error("picker unavailable"));
  expect(await store.promptExportShelf("saved")).toBe(false);
  expect(store.error).toBe("picker unavailable");
  expect(store.busy).toBe(false);
  mocks.fileSave.mockResolvedValue("C:/export.patch");
  mocks.backend.shelfExport.mockRejectedValue(new Error("destination locked"));
  expect(await store.promptExportShelf("saved")).toBe(false);
  expect(store.error).toBe("destination locked");
  expect(store.busy).toBe(false);
  expect(mocks.backend.shelfList).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
  expect(mocks.toast).not.toHaveBeenCalledWith({ title: "shelf.exported" });
});

it("suppresses late export feedback after navigation begins", async () => {
  const store = useStashShelfStore();
  store.shelves = [shelf("saved")];
  mocks.isTauri.mockReturnValue(true);
  mocks.fileSave.mockResolvedValue("C:/export.patch");
  const write = deferred();
  mocks.backend.shelfExport.mockReturnValue(write.promise);
  const pending = store.promptExportShelf("saved");
  await flushPromises();
  expect(mocks.backend.shelfExport).toHaveBeenCalledOnce();
  mocks.workspace.repoPath = "B";
  write.resolve({ path: "C:/export.patch", bytes: 4 });
  expect(await pending).toBe(false);
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
});

it("reports desktop-only export clearly and rejects a missing selection", async () => {
  const store = useStashShelfStore();
  expect(await store.promptExportShelf("missing")).toBe(false);
  store.shelves = [shelf("saved")];
  expect(await store.promptExportShelf("saved")).toBe(false);
  expect(store.error).toBe("shelf.exportDesktopOnly");
  expect(mocks.fileSave).not.toHaveBeenCalled();
  expect(mocks.backend.shelfExport).not.toHaveBeenCalled();
});

it("keeps the selected SHA when stash indexes change and clears it after removal", async () => {
  const store = useStashShelfStore();
  mocks.backend.stashList.mockResolvedValue([entry("first", 0)]);
  await store.refresh();
  store.selectedStashSha = "first";
  mocks.backend.stashList.mockResolvedValue([entry("second", 0), entry("first", 1)]);
  await store.refresh();
  expect(store.selectedStash?.index).toBe(1);
  await store.applyStash(store.selectedStash!.sha);
  expect(mocks.backend.stashApply).toHaveBeenCalledWith({
    path: "A",
    stashRef: "first",
    reinstateIndex: false,
  });
  mocks.backend.stashList.mockResolvedValue([entry("second", 0)]);
  await store.refresh();
  expect(store.selectedStashSha).toBeNull();
});
it("reports an empty stash without success feedback or an unhandled rejection", async () => {
  mocks.backend.stashCreate.mockRejectedValue({ code: "nothingToCommit" });
  const store = useStashShelfStore();
  expect(await store.createStash("empty")).toBe(false);
  expect(store.error).toBe("stash.noChanges");
  expect(mocks.toast).toHaveBeenCalledExactlyOnceWith({ title: "stash.noChanges" });
  expect(store.busy).toBe(false);
});
it("blocks duplicate writes even after switching A to B to A", async () => {
  const pending = deferred();
  mocks.backend.stashCreate.mockReturnValue(pending.promise);
  const store = useStashShelfStore();
  const first = store.createStash("first");
  expect(store.busy).toBe(true);
  expect(await store.createStash("duplicate")).toBe(false);
  mocks.workspace.repoPath = "B";
  expect(store.busy).toBe(false);
  mocks.workspace.repoPath = "A";
  expect(store.busy).toBe(true);
  expect(await store.createStash("duplicate again")).toBe(false);
  pending.resolve();
  expect(await first).toBe(false);
  expect(mocks.backend.stashCreate).toHaveBeenCalledTimes(1);
  expect(mocks.backend.stashList).not.toHaveBeenCalled();
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(store.busy).toBe(false);
});
it("does not submit a stash dialog after its repository changed", async () => {
  const dialog = deferred();
  mocks.dialog.mockReturnValue(dialog.promise);
  const pending = useStashShelfStore().promptStash();
  mocks.workspace.repoPath = "B";
  mocks.workspace.repoPath = "A";
  dialog.resolve({
    message: "old",
    includeUntracked: true,
    keepIndex: true,
    paths: ["old.txt"],
  });
  expect(await pending).toBe(false);
  expect(mocks.backend.stashCreate).not.toHaveBeenCalled();
});
it("keeps creation options and selected paths", async () => {
  mocks.dialog.mockResolvedValue({
    message: "selected",
    includeUntracked: true,
    keepIndex: true,
    paths: ["new.txt", "extra.txt"],
  });
  expect(await useStashShelfStore().promptStash({ paths: ["new.txt"] })).toBe(true);
  expect(mocks.dialog).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ initialPaths: ["new.txt"], includeUntracked: false }),
  );
  expect(mocks.backend.stashCreate).toHaveBeenCalledWith({
    path: "A",
    message: "selected",
    includeUntracked: true,
    keepIndex: true,
    paths: ["new.txt", "extra.txt"],
  });
});
it("honors delete cancellation and invalidates a confirmation on repository change", async () => {
  const store = useStashShelfStore();
  mocks.confirm.mockResolvedValue(false);
  expect(await store.dropStash("first")).toBe(false);
  const confirm = deferred();
  mocks.confirm.mockReturnValue(confirm.promise);
  const pending = store.dropStash("first");
  mocks.workspace.repoPath = "B";
  confirm.resolve(true);
  expect(await pending).toBe(false);
  expect(mocks.backend.stashDrop).not.toHaveBeenCalled();
});

it("captures paths and blocks duplicate dialogs while awaiting creation options", async () => {
  const dialog = deferred();
  mocks.dialog.mockReturnValue(dialog.promise);
  const store = useStashShelfStore();
  const paths = ["first.txt"];
  const pending = store.promptStash({ paths });
  paths[0] = "later.txt";
  expect(store.busy).toBe(true);
  expect(await store.promptStash()).toBe(false);
  expect(await store.dropStash("first")).toBe(false);
  expect(mocks.dialog).toHaveBeenCalledTimes(1);
  expect(mocks.confirm).not.toHaveBeenCalled();
  dialog.resolve({
    message: "saved",
    includeUntracked: false,
    keepIndex: false,
    paths: ["first.txt"],
  });
  expect(await pending).toBe(true);
  expect(mocks.backend.stashCreate).toHaveBeenCalledWith(
    expect.objectContaining({ paths: ["first.txt"] }),
  );
});

it("abandons a dialog as soon as navigation starts, before the visible repository changes", async () => {
  let navigation = 0;
  mocks.workspace.navigationToken = () => navigation;
  const dialog = deferred();
  mocks.dialog.mockReturnValue(dialog.promise);
  const pending = useStashShelfStore().promptStash();
  navigation++;
  dialog.resolve({
    message: "old",
    includeUntracked: true,
    keepIndex: true,
    paths: ["old.txt"],
  });
  expect(await pending).toBe(false);
  expect(mocks.backend.stashCreate).not.toHaveBeenCalled();
});

it("refreshes partial changes and conflicts after failure, preserving the error", async () => {
  mocks.backend.stashApply.mockRejectedValue(new Error("index conflict"));
  const store = useStashShelfStore();
  expect(await store.applyStash("saved", true)).toBe(false);
  expect(mocks.backend.stashApply).toHaveBeenCalledTimes(1);
  expect(mocks.refresh).toHaveBeenCalledOnce();
  expect(mocks.conflicts).toHaveBeenCalledOnce();
  expect(mocks.opState).toHaveBeenCalledOnce();
  expect(mocks.backend.stashList).toHaveBeenCalledOnce();
  expect(store.error).toBe("index conflict");
  expect(store.busy).toBe(false);
});

it("suppresses late mutation feedback once navigation starts", async () => {
  let navigation = 0;
  mocks.workspace.navigationToken = () => navigation;
  const write = deferred();
  mocks.backend.stashPop.mockReturnValue(write.promise);
  const pending = useStashShelfStore().popStash("saved", true);
  navigation++;
  write.resolve();
  expect(await pending).toBe(false);
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
});

it("does not clear stashes that arrived while the confirmation was open", async () => {
  const store = useStashShelfStore();
  store.stashes = [entry("first", 0)];
  const confirmation = deferred();
  mocks.confirm.mockReturnValue(confirmation.promise);
  const pending = store.clearStashes();
  mocks.backend.stashList.mockResolvedValue([entry("new", 0), entry("first", 1)]);
  confirmation.resolve(true);
  expect(await pending).toBe(false);
  expect(mocks.backend.stashClear).not.toHaveBeenCalled();
  expect(store.error).toBe("stash.listChanged");
  expect(store.stashes).toHaveLength(2);
});

it("clears only after confirmation and a matching snapshot", async () => {
  const store = useStashShelfStore();
  store.stashes = [entry("first", 0)];
  mocks.backend.stashList.mockResolvedValue([entry("first", 0)]);
  mocks.confirm.mockResolvedValue(true);
  expect(await store.clearStashes()).toBe(true);
  expect(mocks.backend.stashClear).toHaveBeenCalledExactlyOnceWith({ path: "A" });
});

it("keeps the shelf by default and refreshes all views after a successful apply", async () => {
  mocks.backend.shelfUnshelve.mockResolvedValue({ applied: ["saved.txt"], failed: [] });
  const store = useStashShelfStore();
  expect(await store.unshelve("shelf-id")).toBe(true);
  expect(mocks.backend.shelfUnshelve).toHaveBeenCalledExactlyOnceWith({
    path: "A",
    id: "shelf-id",
    removeApplied: false,
  });
  expect(mocks.refresh).toHaveBeenCalledOnce();
  expect(mocks.conflicts).toHaveBeenCalledOnce();
  expect(mocks.toast).toHaveBeenCalledExactlyOnceWith({ title: "shelf.unshelved" });
});

it("reports failed unshelve, refreshes conflicts and releases the write guard", async () => {
  mocks.backend.shelfUnshelve.mockRejectedValue(new Error("local changes would be overwritten"));
  const store = useStashShelfStore();
  expect(await store.unshelve("shelf-id", true)).toBe(false);
  expect(mocks.backend.shelfUnshelve).toHaveBeenCalledExactlyOnceWith({
    path: "A",
    id: "shelf-id",
    removeApplied: true,
  });
  expect(mocks.conflicts).toHaveBeenCalledOnce();
  expect(mocks.opState).toHaveBeenCalledOnce();
  expect(store.error).toBe("local changes would be overwritten");
  expect(store.busy).toBe(false);
});

it("blocks duplicate unshelve and suppresses feedback after navigation", async () => {
  const pending = deferred();
  mocks.backend.shelfUnshelve.mockReturnValue(pending.promise);
  const store = useStashShelfStore();
  const first = store.unshelve("shelf-id");
  expect(await store.unshelve("shelf-id")).toBe(false);
  mocks.workspace.repoPath = "B";
  pending.resolve({ applied: ["saved.txt"], failed: [] });
  expect(await first).toBe(false);
  expect(mocks.backend.shelfUnshelve).toHaveBeenCalledOnce();
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
});

it("does not announce success if an older backend returns failed paths", async () => {
  mocks.backend.shelfUnshelve.mockResolvedValue({ applied: [], failed: ["conflict.txt"] });
  const store = useStashShelfStore();
  expect(await store.unshelve("shelf-id")).toBe(false);
  expect(store.error).toBe("shelf.applyFailed");
  expect(mocks.toast).toHaveBeenCalledExactlyOnceWith({ title: "shelf.applyFailed" });
});

it("reports partial application and refreshes both the remaining Shelf and conflicts", async () => {
  mocks.backend.shelfUnshelve.mockResolvedValue({
    applied: ["applied.txt"],
    failed: ["conflict.txt"],
  });
  const store = useStashShelfStore();
  expect(await store.unshelve("shelf-id", true)).toBe(false);
  expect(store.error).toBe("shelf.applyPartial");
  expect(mocks.toast).toHaveBeenCalledExactlyOnceWith({ title: "shelf.applyPartial" });
  expect(mocks.backend.shelfList).toHaveBeenCalledOnce();
  expect(mocks.refresh).toHaveBeenCalledOnce();
  expect(mocks.conflicts).toHaveBeenCalledOnce();
  expect(store.busy).toBe(false);
});

it("captures Shelf paths and blocks all overlapping dialogs until creation completes", async () => {
  const dialog = deferred();
  mocks.dialog.mockReturnValue(dialog.promise);
  const store = useStashShelfStore();
  const paths = ["first.txt"];
  const pending = store.promptShelf(paths);
  paths[0] = "later.txt";
  expect(store.busy).toBe(true);
  expect(await store.promptShelf(paths)).toBe(false);
  expect(await store.deleteShelf("saved")).toBe(false);
  expect(await store.promptStash()).toBe(false);
  expect(mocks.dialog).toHaveBeenCalledOnce();
  expect(mocks.confirm).not.toHaveBeenCalled();
  dialog.resolve({ message: " selected ", keepChanges: true, paths: ["first.txt", "extra.txt"] });
  expect(await pending).toBe(true);
  expect(mocks.dialog).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ initialPaths: ["first.txt"] }),
  );
  expect(mocks.backend.shelfCreate).toHaveBeenCalledExactlyOnceWith({
    path: "A",
    message: "selected",
    keepChanges: true,
    paths: ["first.txt", "extra.txt"],
    sourceChangelist: null,
  });
  expect(mocks.toast).toHaveBeenCalledExactlyOnceWith({ title: "shelf.created" });
});

it("invalidates Shelf creation when navigation begins, including A to B to A", async () => {
  for (const switchPath of [false, true]) {
    let navigation = 0;
    mocks.workspace.navigationToken = () => navigation;
    const dialog = deferred();
    mocks.dialog.mockReturnValue(dialog.promise);
    const pending = useStashShelfStore().promptShelf(["first.txt"]);
    if (switchPath) {
      mocks.workspace.repoPath = "B";
      mocks.workspace.repoPath = "A";
    } else navigation++;
    dialog.resolve({ message: "old", keepChanges: false, paths: ["first.txt"] });
    expect(await pending).toBe(false);
  }
  expect(mocks.backend.shelfCreate).not.toHaveBeenCalled();
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("refreshes a saved Shelf after cleanup fails and presents empty creation separately", async () => {
  mocks.dialog.mockResolvedValue({
    message: "new",
    keepChanges: false,
    paths: ["first.txt"],
  });
  mocks.backend.shelfCreate.mockRejectedValue(new Error("Shelf saved but cleanup failed"));
  const store = useStashShelfStore();
  expect(await store.promptShelf(["first.txt"])).toBe(false);
  expect(store.error).toBe("Shelf saved but cleanup failed");
  expect(mocks.backend.shelfList).toHaveBeenCalledOnce();
  expect(mocks.refresh).toHaveBeenCalledOnce();
  mocks.backend.shelfCreate.mockRejectedValue({ code: "nothingToCommit" });
  expect(await store.promptShelf(["first.txt"])).toBe(false);
  expect(store.error).toBe("shelf.noChangesToSave");
  expect(store.busy).toBe(false);
});

it("cancels creation without writes and releases the dialog guard", async () => {
  mocks.dialog.mockResolvedValue(null);
  const store = useStashShelfStore();
  expect(await store.promptShelf([])).toBe(false);
  expect(mocks.dialog).toHaveBeenCalledOnce();
  expect(mocks.backend.shelfCreate).not.toHaveBeenCalled();
  expect(await store.promptShelf(["first.txt"])).toBe(false);
  expect(mocks.backend.shelfCreate).not.toHaveBeenCalled();
  expect(store.busy).toBe(false);
});

it("holds the Shelf deletion guard through confirmation and rejects stale navigation", async () => {
  const store = useStashShelfStore();
  const confirmation = deferred();
  mocks.confirm.mockReturnValue(confirmation.promise);
  const pending = store.deleteShelf("original");
  expect(await store.deleteShelf("other")).toBe(false);
  expect(mocks.confirm).toHaveBeenCalledOnce();
  let navigation = 0;
  mocks.workspace.navigationToken = () => navigation;
  navigation++;
  confirmation.resolve(true);
  expect(await pending).toBe(false);
  expect(mocks.backend.shelfDelete).not.toHaveBeenCalled();
  mocks.confirm.mockResolvedValue(false);
  expect(await store.deleteShelf("original")).toBe(false);
  mocks.confirm.mockResolvedValue(true);
  expect(await store.deleteShelf("original")).toBe(true);
  expect(mocks.backend.shelfDelete).toHaveBeenCalledExactlyOnceWith({ path: "A", id: "original" });
});

it("renames the captured Shelf despite selection changes and rejects stale prompts", async () => {
  const store = useStashShelfStore();
  store.shelves = [
    { id: "original", message: "old" },
    { id: "other", message: "other" },
  ] as any;
  const prompt = deferred();
  mocks.prompt.mockReturnValue(prompt.promise);
  const pending = store.promptRenameShelf("original");
  store.selectedShelfId = "other";
  expect(await store.promptRenameShelf("other")).toBe(false);
  expect(mocks.prompt).toHaveBeenCalledOnce();
  prompt.resolve("  renamed  ");
  expect(await pending).toBe(true);
  expect(mocks.backend.shelfRename).toHaveBeenCalledExactlyOnceWith({
    path: "A",
    id: "original",
    message: "renamed",
  });
  store.shelves = [{ id: "original", message: "old" }] as any;
  const stale = deferred();
  mocks.prompt.mockReturnValue(stale.promise);
  const next = store.promptRenameShelf("original");
  mocks.workspace.repoPath = "B";
  stale.resolve("stale");
  expect(await next).toBe(false);
  expect(mocks.backend.shelfRename).toHaveBeenCalledOnce();
});

it("holds the import guard across the file picker and selects the imported Shelf", async () => {
  mocks.isTauri.mockReturnValue(true);
  const picker = deferred();
  mocks.fileOpen.mockReturnValue(picker.promise);
  mocks.backend.shelfImport.mockResolvedValue({ id: "imported" });
  mocks.backend.shelfList.mockResolvedValue([{ id: "imported", paths: ["a.txt"] }]);
  const store = useStashShelfStore();
  const pending = store.promptImportShelf();
  expect(store.busy).toBe(true);
  expect(await store.promptImportShelf()).toBe(false);
  expect(await store.promptStash()).toBe(false);
  await flushPromises();
  expect(mocks.fileOpen).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    directory: false, multiple: false,
    filters: [{ name: "shelf.patchFiles", extensions: ["patch", "diff"] }],
  }));
  picker.resolve("C:\\补丁 文件\\feature.PATCH");
  expect(await pending).toBe(true);
  expect(mocks.backend.shelfImport).toHaveBeenCalledExactlyOnceWith({
    path: "A", patchFile: "C:\\补丁 文件\\feature.PATCH", message: "feature",
  });
  expect(store.selectedShelfId).toBe("imported");
  expect(mocks.toast).toHaveBeenCalledExactlyOnceWith({ title: "shelf.imported" });
  expect(store.busy).toBe(false);
});

it("abandons native import after navigation or A to B to A while the picker is open", async () => {
  mocks.isTauri.mockReturnValue(true);
  for (const switchPath of [false, true]) {
    let navigation = 0;
    mocks.workspace.navigationToken = () => navigation;
    const picker = deferred();
    mocks.fileOpen.mockReturnValue(picker.promise);
    const pending = useStashShelfStore().promptImportShelf();
    await flushPromises();
    if (switchPath) {
      mocks.workspace.repoPath = "B";
      mocks.workspace.repoPath = "A";
    } else navigation++;
    picker.resolve("/tmp/old.patch");
    expect(await pending).toBe(false);
  }
  expect(mocks.backend.shelfImport).not.toHaveBeenCalled();
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("handles picker cancellation and failures without leaving a pending write", async () => {
  mocks.isTauri.mockReturnValue(true);
  const store = useStashShelfStore();
  mocks.fileOpen.mockResolvedValue(null);
  expect(await store.promptImportShelf()).toBe(false);
  expect(mocks.backend.shelfImport).not.toHaveBeenCalled();
  expect(mocks.toast).not.toHaveBeenCalled();
  mocks.fileOpen.mockRejectedValue(new Error("picker unavailable"));
  expect(await store.promptImportShelf()).toBe(false);
  expect(store.error).toBe("picker unavailable");
  expect(store.busy).toBe(false);
});

it("keeps import errors visible and does not select a late result in another repository", async () => {
  mocks.prompt.mockResolvedValue("/tmp/feature.diff");
  mocks.backend.shelfImport.mockRejectedValue({ code: "nothingToCommit" });
  const store = useStashShelfStore();
  expect(await store.promptImportShelf()).toBe(false);
  expect(store.error).toBe("shelf.noPatchChanges");
  expect(store.selectedShelfId).toBeNull();
  const write = deferred();
  mocks.backend.shelfImport.mockReturnValue(write.promise);
  const pending = store.promptImportShelf();
  await flushPromises();
  mocks.workspace.repoPath = "B";
  const notifications = mocks.toast.mock.calls.length;
  write.resolve({ id: "old-result" });
  expect(await pending).toBe(false);
  expect(store.selectedShelfId).toBeNull();
  expect(mocks.toast).toHaveBeenCalledTimes(notifications);
  expect(store.busy).toBe(false);
});


it("loads recently deleted only on request and clears hidden selection", async () => {
  const store = useStashShelfStore();
  mocks.backend.shelfListDeleted.mockResolvedValue([shelf("deleted")]);
  await store.refresh();
  expect(mocks.backend.shelfListDeleted).not.toHaveBeenCalled();
  await store.setShowDeleted(true);
  expect(store.deletedShelves).toEqual([shelf("deleted")]);
  store.selectedDeletedShelfId = "deleted";
  await store.setShowDeleted(false);
  expect(store.deletedShelves).toEqual([]);
  expect(store.selectedDeletedShelfId).toBeNull();
  expect(mocks.backend.shelfListDeleted).toHaveBeenCalledExactlyOnceWith({ path: "A" });
});

it("discards stale results after rapid show hide show", async () => {
  const store = useStashShelfStore();
  const old = deferred();
  mocks.backend.shelfListDeleted.mockReturnValueOnce(old.promise);
  const first = store.setShowDeleted(true);
  await store.setShowDeleted(false);
  mocks.backend.shelfListDeleted.mockResolvedValue([shelf("current")]);
  await store.setShowDeleted(true);
  old.resolve([shelf("stale")]);
  await first;
  expect(store.deletedShelves).toEqual([shelf("current")]);
  expect(store.loading).toBe(false);
});

it("restores the selected shelf and blocks duplicate writes through refresh", async () => {
  const store = useStashShelfStore();
  store.showDeleted = true;
  store.deletedShelves = [shelf("saved")];
  store.selectedDeletedShelfId = "saved";
  const write = deferred();
  const refresh = deferred();
  mocks.backend.shelfRestore.mockReturnValue(write.promise);
  mocks.backend.shelfList.mockReturnValue(refresh.promise);
  const pending = store.restoreShelf("saved");
  expect(await store.restoreShelf("saved")).toBe(false);
  write.resolve(shelf("saved"));
  await flushPromises();
  expect(store.selectedShelfId).toBe("saved");
  expect(store.selectedDeletedShelfId).toBeNull();
  expect(store.busy).toBe(true);
  expect(await store.restoreShelf("saved")).toBe(false);
  refresh.resolve([shelf("saved")]);
  expect(await pending).toBe(true);
  expect(store.deletedShelves).toEqual([]);
  expect(store.shelves).toEqual([shelf("saved")]);
  expect(store.selectedShelfId).toBe("saved");
  expect(store.busy).toBe(false);
  expect(mocks.backend.shelfRestore).toHaveBeenCalledExactlyOnceWith({ path: "A", id: "saved" });
  expect(mocks.toast).toHaveBeenCalledExactlyOnceWith({ title: "shelf.restored" });
});

it.each([false, true])("ignores a restore response after navigation (path change %s)", async (switchPath) => {
  const store = useStashShelfStore();
  let navigation = 0;
  mocks.workspace.navigationToken = () => navigation;
  store.showDeleted = true;
  store.deletedShelves = [shelf("saved")];
  store.selectedDeletedShelfId = "saved";
  const write = deferred();
  mocks.backend.shelfRestore.mockReturnValue(write.promise);
  const pending = store.restoreShelf("saved");
  if (switchPath) {
    mocks.workspace.repoPath = "B";
    mocks.workspace.repoPath = "A";
    expect(store.selectedDeletedShelfId).toBeNull();
    expect(store.deletedShelves).toEqual([]);
    store.deletedShelves = [shelf("saved")];
    expect(await store.restoreShelf("saved")).toBe(false);
  } else navigation++;
  write.resolve(shelf("saved"));
  expect(await pending).toBe(false);
  expect(store.selectedShelfId).toBeNull();
  expect(mocks.backend.shelfRestore).toHaveBeenCalledOnce();
  expect(mocks.backend.shelfList).not.toHaveBeenCalled();
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("preserves a deleted entry and reports restore failures", async () => {
  const store = useStashShelfStore();
  store.showDeleted = true;
  store.deletedShelves = [shelf("saved")];
  store.selectedDeletedShelfId = "saved";
  mocks.backend.shelfListDeleted.mockResolvedValue([shelf("saved")]);
  mocks.backend.shelfRestore.mockRejectedValue(new Error("destination exists"));
  expect(await store.restoreShelf("saved")).toBe(false);
  expect(store.deletedShelves).toEqual([shelf("saved")]);
  expect(store.selectedDeletedShelfId).toBe("saved");
  expect(store.selectedShelfId).toBeNull();
  expect(store.error).toBe("destination exists");
  expect(mocks.toast).toHaveBeenCalledExactlyOnceWith({ title: "destination exists" });
  expect(store.busy).toBe(false);
});

it("rejects missing or hidden restore targets", async () => {
  const store = useStashShelfStore();
  store.deletedShelves = [shelf("saved")];
  expect(await store.restoreShelf("saved")).toBe(false);
  store.showDeleted = true;
  expect(await store.restoreShelf("missing")).toBe(false);
  expect(mocks.backend.shelfRestore).not.toHaveBeenCalled();
});

it.each([false, true])("does not override selection changed during restore (hide %s)", async (hide) => {
  const store = useStashShelfStore();
  store.showDeleted = true;
  store.deletedShelves = [shelf("saved"), shelf("other")];
  store.selectedDeletedShelfId = "saved";
  mocks.backend.shelfListDeleted.mockResolvedValue([shelf("other")]);
  mocks.backend.shelfList.mockResolvedValue([shelf("saved")]);
  const write = deferred();
  mocks.backend.shelfRestore.mockReturnValue(write.promise);
  const pending = store.restoreShelf("saved");
  if (hide) await store.setShowDeleted(false);
  else store.selectedDeletedShelfId = "other";
  write.resolve(shelf("saved"));
  expect(await pending).toBe(true);
  expect(store.selectedShelfId).toBeNull();
  expect(store.selectedDeletedShelfId).toBe(hide ? null : "other");
});
it('opens a single preview for the captured repository and deleted state without writes', async () => {
  const store = useStashShelfStore();
  store.shelves = [shelf('first')]; store.deletedShelves = [shelf('deleted')]; store.showDeleted = true;
  let navigation = 7; mocks.workspace.navigationToken = () => navigation;
  const dialog = deferred(); mocks.dialog.mockReturnValue(dialog.promise);
  const pending = store.previewShelf('deleted', true);
  await store.previewShelf('first');
  expect(mocks.dialog).toHaveBeenCalledTimes(1);
  expect(mocks.dialog.mock.calls[0]![1]).toEqual({ path: 'A', id: 'deleted', deleted: true, message: 'deleted', navigation: 7 });
  navigation++; mocks.workspace.repoPath = 'B'; dialog.resolve(); await pending;
  expect(store.busy).toBe(false);
  expect(mocks.backend.shelfUnshelve).not.toHaveBeenCalled();
  expect(mocks.backend.shelfRestore).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
});
it('rejects preview for absent or hidden deleted entries', async () => {
  const store = useStashShelfStore(); store.deletedShelves = [shelf('deleted')];
  await store.previewShelf('missing'); await store.previewShelf('deleted', true);
  expect(mocks.dialog).not.toHaveBeenCalled();
});

it('identifies a named multi-file stash and describes an unnamed repository stash', async () => {
  const store = useStashShelfStore();
  mocks.dialog.mockResolvedValue({ message: 'Review later', paths: ['a.txt', 'b.txt'], includeUntracked: false, keepIndex: false });
  await expect(store.promptStash()).resolves.toBe(true);
  expect(mocks.toast).toHaveBeenLastCalledWith({ title: 'stash.created', tone: 'success', description: 'Review later' });
  await expect(store.createStash('')).resolves.toBe(true);
  expect(mocks.toast).toHaveBeenLastCalledWith({ title: 'stash.created', tone: 'success', description: 'stash.savedChanges' });
});
