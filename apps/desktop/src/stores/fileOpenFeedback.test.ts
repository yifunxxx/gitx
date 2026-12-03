import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { flushPromises } from "@vue/test-utils";
import { reactive } from "vue";
import { useFileViewerStore } from "./fileViewerStore";

const mocks = vi.hoisted(() => ({
  fsReadFile: vi.fn(),
  diffFile: vi.fn(),
  fileWriteWorktree: vi.fn(),
  workspace: {} as any,
  refresh: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks }));
vi.mock("./workspaceStore", () => ({
  useWorkspaceStore: () => mocks.workspace,
}));
vi.mock("./layoutStore", () => ({
  useLayoutStore: () => ({ activeEditorKind: "file" }),
}));
vi.mock("./changesStore", () => ({
  useChangesStore: () => ({ refresh: mocks.refresh }),
}));
vi.mock("@/composables/useToast", () => ({ toast: mocks.toast }));

function deferred() {
  let resolve!: (value: any) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<any>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const hunks = [{ index: 0 }];
const diff = (text: string | null) => ({ rightText: text, hunks });
let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  vi.resetAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
  mocks.workspace = reactive({
    repoPath: "C:/repo",
    folderPath: "C:/repo",
    repoId: "repo",
    isRepo: true,
    token: 1,
    navigationToken() {
      return this.token;
    },
    appliedOpenToken() {
      return this.token;
    },
  });
  mocks.fsReadFile.mockResolvedValue("disk\n");
  mocks.fileWriteWorktree.mockResolvedValue(null);
  mocks.diffFile.mockResolvedValue(diff("disk\n"));
});
afterEach(() => disposePinia(pinia));

async function openWithSlowGutters() {
  const read = deferred();
  mocks.diffFile.mockReturnValueOnce(read.promise);
  const store = useFileViewerStore();
  let finished = false;
  const opening = store.open("note.txt").then(() => {
    finished = true;
  });
  await flushPromises();
  return {
    store,
    tab: store.tabs[0]!,
    read,
    opening,
    finished: () => finished,
  };
}

it("finishes opening complete disk text while optional Git marks are still pending", async () => {
  const { tab, read, opening, finished } = await openWithSlowGutters();
  const waiting = {
    finished: finished(),
    loading: tab.loading,
    text: tab.text,
    baseline: tab.baseline,
    generation: tab.loadGeneration,
    hunks: tab.hunks,
  };
  read.resolve(diff("disk\n"));
  await opening;
  await flushPromises();
  expect(waiting).toEqual({
    finished: true,
    loading: false,
    text: "disk\n",
    baseline: "disk\n",
    generation: 1,
    hunks: [],
  });
  expect(tab).toMatchObject({
    hunks,
    loadGeneration: 1,
    dirty: false,
    editable: true,
  });
});

it("keeps loading until strict disk reading finishes, including an empty file", async () => {
  const disk = deferred(),
    marks = deferred();
  mocks.fsReadFile.mockReturnValueOnce(disk.promise);
  mocks.diffFile.mockReturnValueOnce(marks.promise);
  const store = useFileViewerStore();
  const opening = store.open("empty.txt");
  await flushPromises();
  expect(store.tabs[0]!.loading).toBe(true);
  expect(mocks.diffFile).not.toHaveBeenCalled();
  disk.resolve("");
  await flushPromises();
  const ready = {
    loading: store.tabs[0]!.loading,
    generation: store.tabs[0]!.loadGeneration,
  };
  marks.resolve(diff(""));
  await opening;
  expect(ready).toEqual({ loading: false, generation: 1 });
  expect(store.tabs[0]!.text).toBe("");
});

it.each([false, true])(
  "keeps edits when initial marks settle (failure: %s)",
  async (failure) => {
    const { store, tab, read, opening } = await openWithSlowGutters();
    store.setDocument(tab.id, "new draft\n");
    if (failure) read.reject(new Error("HEAD unavailable"));
    else read.resolve(diff("disk\n"));
    await opening;
    await flushPromises();
    expect(tab).toMatchObject({
      text: "new draft\n",
      baseline: "disk\n",
      dirty: true,
      loading: false,
      editable: true,
      hunks: [],
      loadGeneration: 1,
    });
    expect(mocks.toast).not.toHaveBeenCalled();
  },
);

it.each([false, true])(
  "allows saves and coalesces their marks behind initial reading (failure: %s)",
  async (failure) => {
    const { store, tab, read, opening } = await openWithSlowGutters();
    mocks.diffFile.mockResolvedValue(diff("second\n"));
    store.setDocument(tab.id, "first\n");
    const first = await store.save(tab.id);
    store.setDocument(tab.id, "second\n");
    const second = await store.save(tab.id);
    const pendingReads = mocks.diffFile.mock.calls.length;
    if (failure) read.reject(new Error("old HEAD unavailable"));
    else read.resolve(diff("disk\n"));
    await opening;
    await flushPromises();
    expect([first, second]).toEqual([true, true]);
    expect(pendingReads).toBe(1);
    expect(mocks.diffFile).toHaveBeenCalledTimes(2);
    expect(
      mocks.fileWriteWorktree.mock.calls.map(([args]) => args.content),
    ).toEqual(["first\n", "second\n"]);
    expect(tab).toMatchObject({
      text: "second\n",
      baseline: "second\n",
      dirty: false,
      saving: false,
      hunks,
      loadGeneration: 1,
    });
  },
);

it.each(["different\n", null])(
  "ignores marks for a changed disk snapshot: %s",
  async (text) => {
    const { tab, read, opening } = await openWithSlowGutters();
    read.resolve(diff(text));
    await opening;
    await flushPromises();
    expect(tab).toMatchObject({
      text: "disk\n",
      baseline: "disk\n",
      hunks: [],
      editable: true,
    });
  },
);

it("keeps a clean file editable after auxiliary failure without a save error", async () => {
  const { tab, read, opening } = await openWithSlowGutters();
  const ready = !tab.loading;
  read.reject(new Error("HEAD unavailable"));
  await opening;
  await flushPromises();
  expect(ready).toBe(true);
  expect(tab).toMatchObject({
    text: "disk\n",
    baseline: "disk\n",
    hunks: [],
    editable: true,
  });
  expect(mocks.toast).not.toHaveBeenCalled();
});

it.each(["close", "navigation", "rename", "dispose"])(
  "discards late initial marks after %s",
  async (change) => {
    const { store, tab, read, opening } = await openWithSlowGutters();
    if (change === "close") store.closeTab(tab.id);
    if (change === "navigation") mocks.workspace.token++;
    if (change === "rename")
      store.applyFileMutation("C:/repo", "rename", [
        { path: "note.txt", destination: "renamed.txt" },
      ]);
    if (change === "dispose") store.$dispose();
    read.resolve(diff("disk\n"));
    await opening;
    await flushPromises();
    expect(tab.hunks).toEqual([]);
    if (change === "rename") expect(tab.path).toBe("renamed.txt");
  },
);

it("keeps a reopened tab independent of the closed tab's pending marks", async () => {
  const { store, tab, read, opening } = await openWithSlowGutters();
  store.closeTab(tab.id);
  mocks.fsReadFile.mockResolvedValueOnce("reopened\n");
  mocks.diffFile.mockResolvedValueOnce(diff("reopened\n"));
  await store.open("note.txt");
  const reopened = store.tabs[0]!;
  read.resolve(diff("disk\n"));
  await opening;
  await flushPromises();
  expect(reopened).not.toBe(tab);
  expect(reopened).toMatchObject({
    text: "reopened\n",
    baseline: "reopened\n",
    hunks,
  });
});

it("does not reload or lose the latest reveal when reopening during mark reading", async () => {
  const { store, tab, read, opening } = await openWithSlowGutters();
  await store.open("note.txt", { folderPath: "C:/repo", line: 2, column: 3 });
  expect(mocks.fsReadFile).toHaveBeenCalledOnce();
  expect(mocks.diffFile).toHaveBeenCalledOnce();
  expect(store.tabs).toHaveLength(1);
  read.resolve(diff("disk\n"));
  await opening;
  expect(tab.reveal).toEqual({ line: 2, column: 3 });
});

it("does not start auxiliary reads after disposal during disk reading", async () => {
  const disk = deferred();
  mocks.fsReadFile.mockReturnValueOnce(disk.promise);
  const store = useFileViewerStore();
  const opening = store.open("note.txt");
  store.$dispose();
  disk.resolve("disk\n");
  await opening;
  expect(mocks.diffFile).not.toHaveBeenCalled();
  expect(store.tabs[0]!.text).toBe("");
});

it("preserves strict disk errors without attempting optional Git reads", async () => {
  mocks.fsReadFile.mockRejectedValueOnce(new Error("file is not valid UTF-8"));
  const store = useFileViewerStore();
  await store.open("binary.dat");
  expect(store.tabs[0]).toMatchObject({
    loading: false,
    editable: false,
    dirty: false,
  });
  expect(store.tabs[0]!.loadError).toContain("file is not valid UTF-8");
  expect(store.tabs[0]!.text).toBe("");
  expect(mocks.diffFile).not.toHaveBeenCalled();
  expect(await store.saveActive()).toBe(false);
});

it.each(["folder", "large"])(
  "skips auxiliary Git reading for %s text",
  async (kind) => {
    if (kind === "folder") mocks.workspace.isRepo = false;
    const text = kind === "large" ? "x".repeat(5 * 1024 * 1024 + 1) : "disk\n";
    mocks.fsReadFile.mockResolvedValueOnce(text);
    const store = useFileViewerStore();
    await store.open("note.txt");
    expect(store.tabs[0]).toMatchObject({
      text,
      loading: false,
      editable: true,
    });
    expect(mocks.diffFile).not.toHaveBeenCalled();
  },
);
