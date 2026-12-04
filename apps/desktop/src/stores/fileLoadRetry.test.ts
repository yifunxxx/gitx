import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { flushPromises } from "@vue/test-utils";
import { reactive } from "vue";
import { useFileViewerStore } from "./fileViewerStore";

const mocks = vi.hoisted(() => ({
  fsReadFile: vi.fn(),
  diffFile: vi.fn(),
  fileWriteWorktree: vi.fn(),
  fsWriteFile: vi.fn(),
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
  mocks.fsReadFile.mockResolvedValue("recovered\n");
  mocks.diffFile.mockResolvedValue({ rightText: "recovered\n", hunks: [] });
  mocks.fileWriteWorktree.mockResolvedValue(null);
  mocks.fsWriteFile.mockResolvedValue(null);
});
afterEach(() => disposePinia(pinia));

async function failed() {
  mocks.fsReadFile.mockRejectedValueOnce(new Error("read denied"));
  const store = useFileViewerStore();
  await store.open("note.txt");
  return { store, tab: store.tabs[0]! };
}

it("keeps read errors separate from file contents and refuses saving them", async () => {
  const { store, tab } = await failed();
  expect(tab).toMatchObject({
    loadError: "read denied",
    text: "",
    baseline: "",
    editable: false,
    dirty: false,
    loading: false,
  });
  store.setDocument(tab.id, "overwrite");
  expect(tab.text).toBe("");
  expect(await store.save(tab.id)).toBe(false);
  expect(mocks.fileWriteWorktree).not.toHaveBeenCalled();
});

it("recovers the same tab from a strict disk read and allows editing and saving", async () => {
  const { store, tab } = await failed();
  const generation = tab.loadGeneration;
  await store.retryLoad(tab.id);
  expect(store.tabs[0]).toBe(tab);
  expect(tab).toMatchObject({
    loadError: null,
    text: "recovered\n",
    baseline: "recovered\n",
    editable: true,
    loading: false,
    loadGeneration: generation + 1,
  });
  store.setDocument(tab.id, "saved\n");
  expect(await store.save(tab.id)).toBe(true);
  expect(mocks.fileWriteWorktree).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ filePath: "note.txt", content: "saved\n" }),
  );
});

it("deduplicates repeated retries while preserving the failed message and loading state", async () => {
  const { store, tab } = await failed();
  const read = deferred();
  mocks.fsReadFile.mockReturnValueOnce(read.promise);
  const retry = store.retryLoad(tab.id);
  void store.retryLoad(tab.id);
  await store.open("note.txt");
  expect(mocks.fsReadFile).toHaveBeenCalledTimes(2);
  expect(tab).toMatchObject({
    loading: true,
    loadError: "read denied",
    editable: false,
  });
  read.resolve("recovered\n");
  await retry;
  expect(tab.loadError).toBeNull();
  expect(store.tabs).toHaveLength(1);
});

it("retains a current second error then succeeds on the next attempt", async () => {
  const { store, tab } = await failed();
  mocks.fsReadFile.mockRejectedValueOnce(new Error("still missing"));
  await store.retryLoad(tab.id);
  expect(tab).toMatchObject({
    loadError: "still missing",
    text: "",
    editable: false,
    loading: false,
  });
  await store.retryLoad(tab.id);
  expect(tab.loadError).toBeNull();
  expect(mocks.toast).not.toHaveBeenCalled();
});

it.each(["clean", "draft"])(
  "never reloads an already readable %s tab",
  async (kind) => {
    const store = useFileViewerStore();
    await store.open("note.txt");
    const tab = store.tabs[0]!;
    if (kind === "draft") store.setDocument(tab.id, "draft");
    await store.retryLoad(tab.id);
    expect(mocks.fsReadFile).toHaveBeenCalledOnce();
    expect(tab.text).toBe(kind === "draft" ? "draft" : "recovered\n");
  },
);

it.each(["mutation", "operation", "restore", "saving", "dirty", "disposed"])(
  "blocks retry during %s",
  async (kind) => {
    const { store, tab } = await failed();
    if (kind === "mutation") store.fileMutationPending = true;
    if (kind === "operation") tab.fileOperationPending = true;
    if (kind === "restore") tab.restorePending = true;
    if (kind === "saving") tab.saving = true;
    if (kind === "dirty") tab.dirty = true;
    if (kind === "disposed") store.$dispose();
    await store.retryLoad(tab.id);
    expect(mocks.fsReadFile).toHaveBeenCalledOnce();
    expect(tab.loadError).toBe("read denied");
  },
);

it.each(["close", "navigation", "dispose"])(
  "ignores a retry result after %s",
  async (kind) => {
    const { store, tab } = await failed();
    const read = deferred();
    mocks.fsReadFile.mockReturnValueOnce(read.promise);
    const retry = store.retryLoad(tab.id);
    if (kind === "close") store.closeTab(tab.id);
    if (kind === "navigation") mocks.workspace.token++;
    if (kind === "dispose") store.$dispose();
    read.resolve("obsolete");
    await retry;
    expect(tab.text).toBe("");
    expect(mocks.diffFile).not.toHaveBeenCalled();
  },
);

it("isolates a closed tab's failed retry from its same-name replacement", async () => {
  const { store, tab } = await failed();
  const read = deferred();
  mocks.fsReadFile.mockReturnValueOnce(read.promise);
  const retry = store.retryLoad(tab.id);
  store.closeTab(tab.id);
  await store.open("note.txt");
  const replacement = store.tabs[0]!;
  read.reject(new Error("obsolete failure"));
  await retry;
  expect(replacement).not.toBe(tab);
  expect(replacement).toMatchObject({
    loadError: null,
    text: "recovered\n",
    editable: true,
  });
});

it.each(["folder", "nested", "renamed"])(
  "uses the current %s path for retry",
  async (kind) => {
    if (kind === "folder") mocks.workspace.isRepo = false;
    if (kind === "nested")
      mocks.workspace.roots = [
        { id: "nested", worktreeRoot: "C:/repo/nested" },
      ];
    mocks.fsReadFile.mockRejectedValueOnce(new Error("read denied"));
    const store = useFileViewerStore();
    await store.open(kind === "nested" ? "nested/note.txt" : "note.txt", {
      folderPath: "C:/repo",
    });
    const tab = store.tabs[0]!;
    if (kind === "renamed")
      store.applyFileMutation("C:/repo", "rename", [
        { path: "note.txt", destination: "renamed.txt" },
      ]);
    await store.retryLoad(tab.id);
    expect(mocks.fsReadFile).toHaveBeenLastCalledWith({
      folderPath: "C:/repo",
      filePath:
        kind === "nested"
          ? "nested/note.txt"
          : kind === "renamed"
            ? "renamed.txt"
            : "note.txt",
    });
    if (kind !== "renamed") expect(mocks.diffFile).not.toHaveBeenCalled();
  },
);

it("does not wait for optional Git marks when a retry has read complete text", async () => {
  const { store, tab } = await failed();
  const marks = deferred();
  mocks.diffFile.mockReturnValueOnce(marks.promise);
  let finished = false;
  const retry = store.retryLoad(tab.id).then(() => {
    finished = true;
  });
  await flushPromises();
  const state = {
    finished,
    loading: tab.loading,
    error: tab.loadError,
    text: tab.text,
  };
  marks.resolve({ rightText: "recovered\n", hunks: [] });
  await retry;
  expect(state).toEqual({
    finished: true,
    loading: false,
    error: null,
    text: "recovered\n",
  });
});
