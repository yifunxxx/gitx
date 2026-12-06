import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { reactive } from "vue";
import { flushPromises } from "@vue/test-utils";
import { useRepoAtRevStore } from "./repoAtRevStore";

const m = vi.hoisted(() => ({
  ws: {} as any,
  layout: { activeEditorKind: "welcome" },
  revisionResolve: vi.fn(),
  treeList: vi.fn(),
  blobRead: vi.fn(),
  openRevDiff: vi.fn(),
  checkoutPathFromRev: vi.fn(),
  confirm: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m }));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("./layoutStore", () => ({ useLayoutStore: () => m.layout }));
vi.mock("./diffStore", () => ({ useDiffStore: () => ({ openRevDiff: m.openRevDiff }) }));
vi.mock("./changesStore", () => ({ useChangesStore: () => ({ refresh: m.refresh }) }));
vi.mock("@/composables/useConfirm", () => ({ confirmDialog: m.confirm }));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn() }));
vi.mock("./worktreeRestoreEditors", () => ({
  beginWorktreeRestore: () => ({ restored() {}, release() {} }),
}));

const first = "a".repeat(40),
  second = "b".repeat(40);
const entries = (dir = "") => [
  { path: `${dir}file.txt`, name: "file.txt", kind: "blob", mode: "100644", sha: "blob", size: 1 },
  { path: `${dir}nested`, name: "nested", kind: "tree", mode: "040000", sha: "tree", size: null },
];
function deferred<T = any>() {
  let resolve!: (v: T) => void, reject!: (e: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
let pinia: ReturnType<typeof createPinia>, head: string;
beforeEach(() => {
  vi.resetAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
  head = first;
  m.ws = reactive({
    repoPath: "repo",
    repoId: "id",
    isRepo: true,
    generation: 0,
    navigationToken() {
      return this.generation;
    },
  });
  m.layout.activeEditorKind = "welcome";
  m.revisionResolve.mockImplementation(async ({ rev }) => (rev === "HEAD" ? head : rev));
  m.treeList.mockImplementation(async ({ dir }) => entries(dir ? `${dir}/` : ""));
  m.blobRead.mockImplementation(async ({ rev, filePath }) => ({
    rev,
    path: filePath,
    text: rev === "HEAD" ? head : rev,
    binary: false,
    tooLarge: false,
    size: 40,
  }));
  m.confirm.mockResolvedValue(true);
});
afterEach(() => disposePinia(pinia));
async function open() {
  const store = useRepoAtRevStore();
  await store.open("HEAD");
  return { store, tab: store.tabs[0]! };
}

it("keeps files, subdirectories and local comparisons at the displayed snapshot after HEAD moves", async () => {
  const { store, tab } = await open();
  head = second;
  await store.openEntry(tab, tab.entries[0]!);
  expect(tab.blob?.text).toBe(first);
  await store.compareLocal(tab);
  expect(m.openRevDiff).toHaveBeenCalledWith("file.txt", first, "WORKTREE");
  await store.openEntry(tab, tab.entries[1]!);
  expect(m.treeList).toHaveBeenLastCalledWith({ path: "repo", rev: first, dir: "nested" });
  await store.goUp(tab);
  expect(m.treeList).toHaveBeenLastCalledWith({ path: "repo", rev: first, dir: "" });
  expect(m.revisionResolve).toHaveBeenCalledTimes(1);
});

it("restores the previewed snapshot when HEAD moves while confirmation is open", async () => {
  const { store, tab } = await open();
  await store.openEntry(tab, tab.entries[0]!);
  const confirmation = deferred();
  m.confirm.mockReturnValueOnce(confirmation.promise);
  const restoring = store.restoreFile(tab);
  head = second;
  expect(m.confirm.mock.calls[0]![0].message).toContain(first);
  confirmation.resolve(true);
  expect(await restoring).toBe(true);
  expect(m.checkoutPathFromRev).toHaveBeenCalledWith({
    repoId: "id",
    path: "repo",
    rev: first,
    filePath: "file.txt",
  });
});

it("pins the directory before its first read, even when HEAD moves during that read", async () => {
  const response = deferred();
  m.treeList.mockReturnValueOnce(response.promise);
  const store = useRepoAtRevStore(),
    opening = store.open("HEAD");
  await flushPromises();
  head = second;
  response.resolve(entries());
  await opening;
  expect(m.treeList).toHaveBeenCalledWith({ path: "repo", rev: first, dir: "" });
  await store.openEntry(store.tabs[0]!, store.tabs[0]!.entries[0]!);
  expect(store.tabs[0]!.blob?.text).toBe(first);
});

it("keeps the same revision when a failed file is retried", async () => {
  const { store, tab } = await open();
  m.blobRead.mockRejectedValueOnce(new Error("file denied"));
  await store.openEntry(tab, tab.entries[0]!);
  head = second;
  await store.retryBlob(tab);
  expect(tab.blob?.text).toBe(first);
});

it("keeps the resolved revision when the initial directory read fails and is retried", async () => {
  m.treeList.mockRejectedValueOnce(new Error("directory denied"));
  const { store, tab } = await open();
  head = second;
  expect(tab.error).toContain("directory denied");
  await store.loadDir(tab, "");
  expect(m.treeList).toHaveBeenLastCalledWith({ path: "repo", rev: first, dir: "" });
  expect(m.revisionResolve).toHaveBeenCalledTimes(1);
});

it("preserves a reopened tab's snapshot and reading position", async () => {
  const { store, tab } = await open();
  await store.openEntry(tab, tab.entries[1]!);
  await store.openEntry(tab, tab.entries[0]!);
  head = second;
  await store.open("HEAD");
  expect(tab.dir).toBe("nested");
  expect(tab.blob?.text).toBe(first);
  expect(m.revisionResolve).toHaveBeenCalledTimes(1);
});

it("exposes resolution failure as retryable directory failure without reading a mutable revision", async () => {
  m.revisionResolve.mockRejectedValueOnce(new Error("unknown revision"));
  const { store, tab } = await open();
  expect(tab.error).toContain("unknown revision");
  expect(tab.loading).toBe(false);
  expect(m.treeList).not.toHaveBeenCalled();
  await store.loadDir(tab, "");
  expect(tab.entries).toHaveLength(2);
});

it.each(["close", "navigation", "dispose"])(
  "does not read a directory after %s during resolution",
  async (change) => {
    const resolution = deferred();
    m.revisionResolve.mockReturnValueOnce(resolution.promise);
    const store = useRepoAtRevStore(),
      opening = store.open("HEAD"),
      tab = store.tabs[0]!;
    if (change === "close") store.closeTab(tab.id);
    else if (change === "navigation") ++m.ws.generation;
    else store.$dispose();
    resolution.resolve(first);
    await opening;
    expect(m.treeList).not.toHaveBeenCalled();
    expect(tab.entries).toEqual([]);
  },
);

it("deduplicates repeat opens during resolution and retains loading feedback", async () => {
  const resolution = deferred();
  m.revisionResolve.mockReturnValueOnce(resolution.promise);
  const store = useRepoAtRevStore(),
    opening = store.open("HEAD");
  await store.open("HEAD");
  await store.loadDir(store.tabs[0]!, "");
  expect(store.tabs).toHaveLength(1);
  expect(store.tabs[0]!.loading).toBe(true);
  expect(m.revisionResolve).toHaveBeenCalledTimes(1);
  expect(m.treeList).not.toHaveBeenCalled();
  resolution.resolve(first);
  await opening;
  expect(store.tabs[0]!.loading).toBe(false);
});

it("resolves again after closing and reopening the same named revision", async () => {
  const { store, tab } = await open();
  store.closeTab(tab.id);
  head = second;
  await store.open("HEAD");
  const next = store.tabs[0]!;
  await store.openEntry(next, next.entries[0]!);
  expect(next.blob?.text).toBe(second);
  expect(m.revisionResolve).toHaveBeenCalledTimes(2);
});

it("explicit refresh updates the snapshot and clears the old selection while resolving", async () => {
  const { store, tab } = await open();
  await store.openEntry(tab, tab.entries[0]!);
  const resolution = deferred();
  m.revisionResolve.mockReturnValueOnce(resolution.promise);
  const refreshing = store.refresh(tab);
  expect(tab.loading).toBe(true);
  expect(tab.entries).toEqual([]);
  expect(tab.blob).toBeNull();
  expect(tab.selectedPath).toBeNull();
  await store.compareLocal(tab);
  expect(await store.restoreFile(tab)).toBe(false);
  expect(m.openRevDiff).not.toHaveBeenCalled();
  expect(m.confirm).not.toHaveBeenCalled();
  await store.refresh(tab);
  expect(m.revisionResolve).toHaveBeenCalledTimes(2);
  resolution.resolve(second);
  await refreshing;
  await store.openEntry(tab, tab.entries[0]!);
  expect(tab.blob?.text).toBe(second);
  expect(tab.rev).toBe("HEAD");
  expect(tab.snapshotRev).toBe(second);
});

it("refresh cancels an older restore confirmation even when the path still exists", async () => {
  const { store, tab } = await open();
  await store.openEntry(tab, tab.entries[0]!);
  const confirmation = deferred();
  m.confirm.mockReturnValueOnce(confirmation.promise);
  const restoring = store.restoreFile(tab);
  head = second;
  await store.refresh(tab);
  await store.openEntry(tab, tab.entries[0]!);
  confirmation.resolve(true);
  expect(await restoring).toBe(false);
  expect(m.checkoutPathFromRev).not.toHaveBeenCalled();
});

it("refresh ignores a delayed preview from the previous snapshot", async () => {
  const { store, tab } = await open(),
    old = deferred();
  m.blobRead.mockReturnValueOnce(old.promise);
  const reading = store.openEntry(tab, tab.entries[0]!);
  head = second;
  await store.refresh(tab);
  await store.openEntry(tab, tab.entries[0]!);
  old.resolve({ text: first });
  await reading;
  expect(tab.blob?.text).toBe(second);
});

it("retry after a failed refresh resolution does not fall back to the old snapshot", async () => {
  const { store, tab } = await open();
  m.revisionResolve.mockRejectedValueOnce(new Error("ref deleted"));
  await store.refresh(tab);
  expect(tab.snapshotRev).toBeNull();
  expect(tab.error).toContain("ref deleted");
  expect(tab.entries).toEqual([]);
  head = second;
  await store.loadDir(tab, tab.dir);
  expect(m.treeList).toHaveBeenLastCalledWith({ path: "repo", rev: second, dir: "" });
});

it("does not publish an older resolution after closing and reopening the tab", async () => {
  const resolution = deferred();
  m.revisionResolve.mockReturnValueOnce(resolution.promise);
  const store = useRepoAtRevStore(),
    opening = store.open("HEAD"),
    old = store.tabs[0]!;
  store.closeTab(old.id);
  head = second;
  await store.open("HEAD");
  resolution.resolve(first);
  await opening;
  expect(old.snapshotRev).toBeNull();
  expect(store.tabs[0]!.snapshotRev).toBe(second);
  expect(m.treeList).toHaveBeenCalledTimes(1);
});

it("drops an older resolution when a newer directory request supersedes it", async () => {
  const resolution = deferred();
  m.revisionResolve.mockReturnValueOnce(resolution.promise);
  const store = useRepoAtRevStore(),
    opening = store.open("HEAD"),
    tab = store.tabs[0]!;
  head = second;
  await store.loadDir(tab, "nested");
  resolution.reject(new Error("stale resolve failure"));
  await opening;
  expect(tab.snapshotRev).toBe(second);
  expect(tab.dir).toBe("nested");
  expect(tab.error).toBeNull();
  expect(tab.loading).toBe(false);
  expect(m.treeList).toHaveBeenCalledTimes(1);
});

it.each([first, "v1.0", "HEAD^{tree}"])(
  "keeps the original %s label with a resolved target",
  async (input) => {
    m.revisionResolve.mockResolvedValue(first);
    const store = useRepoAtRevStore();
    await store.open(input);
    const tab = store.tabs[0]!;
    expect(tab.rev).toBe(input);
    expect(tab.snapshotRev).toBe(first);
    await store.openEntry(tab, tab.entries[0]!);
    await store.compareLocal(tab);
    expect(m.openRevDiff).toHaveBeenCalledWith("file.txt", first, "WORKTREE");
  },
);
