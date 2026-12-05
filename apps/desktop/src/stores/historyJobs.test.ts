import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { reactive } from "vue";
import { useHistoryStore } from "./historyStore";
import { useRepoAtRevStore } from "./repoAtRevStore";
import { useJobsStore } from "./jobsStore";

const m = vi.hoisted(() => ({
  ws: {} as any,
  fileHistory: vi.fn(),
  diffFileAt: vi.fn(),
  treeList: vi.fn(),
  revisionResolve: vi.fn(),
  blobRead: vi.fn(),
  jobList: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m }));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("./layoutStore", () => ({ useLayoutStore: () => ({}) }));
vi.mock("./diffStore", () => ({ useDiffStore: () => ({}) }));
vi.mock("./changesStore", () => ({ useChangesStore: () => ({}) }));
vi.mock("@/i18n", () => ({
  i18n: { global: { t: (key: string, args?: object) => `${key} ${JSON.stringify(args ?? {})}` } },
}));

const commits = ["first", "second"].map((sha) => ({
  sha,
  shortSha: sha,
  parents: ["parent"],
  subject: sha,
  author: "QA",
  authorEmail: "qa@example.invalid",
  authorTime: 0,
  pathAtCommit: "old.txt",
  origPath: null,
  status: "M",
}));
const page = { commits, truncated: false, nextOffset: 2 };
const entries = ["one.txt", "two.txt"].map((path) => ({
  name: path,
  path,
  kind: "blob" as const,
  mode: "100644",
  sha: "blob",
  size: 1,
}));
const diff = { path: "old.txt", hunks: [], binary: false, tooLarge: false };
const blob = {
  path: "one.txt",
  text: "content",
  rev: "revision",
  binary: false,
  tooLarge: false,
  size: 7,
};
function deferred() {
  let resolve!: (value: any) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<any>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  vi.resetAllMocks();
  m.revisionResolve.mockImplementation(async ({ rev }) => rev);
  pinia = createPinia();
  setActivePinia(pinia);
  m.ws = reactive({
    repoPath: "source-A",
    repoId: "A",
    isRepo: true,
    generation: 0,
    navigationToken() {
      return this.generation;
    },
  });
  m.fileHistory.mockResolvedValue(page);
  m.diffFileAt.mockResolvedValue(diff);
  m.treeList.mockResolvedValue(entries);
  m.blobRead.mockResolvedValue(blob);
  m.jobList.mockResolvedValue([]);
});
afterEach(() => disposePinia(pinia));

const kinds = ["history", "diff", "directory", "file"] as const;
type Kind = (typeof kinds)[number];
async function prepare(kind: Kind) {
  const h = useHistoryStore(),
    r = useRepoAtRevStore(),
    jobs = useJobsStore();
  await h.openFileHistory("new.txt");
  await r.open("revision");
  const ht = h.tabs[0]!,
    rt = r.tabs[0]!;
  const backend = {
    history: m.fileHistory,
    diff: m.diffFileAt,
    directory: m.treeList,
    file: m.blobRead,
  }[kind];
  backend.mockClear();
  const read = () =>
    kind === "history"
      ? h.load(ht, true)
      : kind === "diff"
        ? h.select(ht, "second")
        : kind === "directory"
          ? r.loadDir(rt, "folder")
          : r.openEntry(rt, rt.entries[0]!);
  const title = {
    history: "history.readingHistory",
    diff: "history.readingDiff",
    directory: "history.readingDirectory",
    file: "history.readingFile",
  }[kind];
  const error = () =>
    kind === "history"
      ? ht.error
      : kind === "diff"
        ? ht.diffError
        : kind === "directory"
          ? rt.error
          : rt.blobError;
  const value = { history: page, diff, directory: entries, file: blob }[kind];
  const store = kind === "history" || kind === "diff" ? h : r;
  const tab = kind === "history" || kind === "diff" ? ht : rt;
  return { h, r, jobs, ht, rt, backend, read, title, error, value, store, tab };
}

it.each(kinds)(
  "tracks a pending %s read with its target and repository until it settles",
  async (kind) => {
    const x = await prepare(kind),
      pending = deferred();
    x.backend.mockReturnValueOnce(pending.promise);
    const read = x.read();
    expect(x.jobs.running).toHaveLength(1);
    expect(x.jobs.running[0]).toMatchObject({
      title: expect.stringContaining(x.title),
      message: "source-A",
      cancellable: false,
    });
    const target = { history: "new.txt", diff: "old.txt", directory: "folder", file: "one.txt" }[
      kind
    ];
    expect(x.jobs.running[0]?.title).toContain(target);
    if (kind === "diff") expect(x.jobs.running[0]?.title).toContain("second");
    if (kind === "directory" || kind === "file")
      expect(x.jobs.running[0]?.title).toContain("revision");
    await x.jobs.refresh();
    expect(x.jobs.count).toBe(1);
    pending.resolve(x.value);
    await read;
    expect(x.jobs.count).toBe(0);
    expect(x.error()).toBeNull();
  },
);

it.each(kinds)("ends a failed %s task and allows a new independent retry", async (kind) => {
  const x = await prepare(kind),
    pending = deferred();
  x.backend.mockReturnValueOnce(pending.promise);
  const read = x.read();
  const id = x.jobs.running[0]?.id;
  expect(id).toBeDefined();
  pending.reject(new Error("read denied"));
  await read;
  expect(x.jobs.count).toBe(0);
  expect(x.error()).toContain("read denied");
  const retry = deferred();
  x.backend.mockReturnValueOnce(retry.promise);
  const again = x.read();
  expect(x.jobs.running[0]?.id).not.toBe(id);
  expect(x.jobs.count).toBe(1);
  retry.resolve(x.value);
  await again;
  expect(x.error()).toBeNull();
  expect(x.jobs.count).toBe(0);
});

it.each(kinds)("ends a %s task even when the adapter throws synchronously", async (kind) => {
  const x = await prepare(kind);
  let wasTracked = false;
  x.backend.mockImplementationOnce(() => {
    wasTracked = x.jobs.count === 1;
    throw new Error("synchronous failure");
  });
  await x.read();
  // Public state and the existing error surface are the contract; no hung task.
  expect(x.error()).toContain("synchronous failure");
  expect(x.jobs.count).toBe(0);
  expect(wasTracked).toBe(true);
});

it.each(kinds)(
  "keeps the source %s task alive across navigation and ignores stale results",
  async (kind) => {
    const x = await prepare(kind),
      pending = deferred();
    x.backend.mockReturnValueOnce(pending.promise);
    const read = x.read();
    m.ws.repoPath = "destination-B";
    m.ws.repoId = "B";
    expect(x.jobs.running).toHaveLength(1);
    expect(x.jobs.running[0]?.message).toBe("source-A");
    expect(x.store.tabs).toHaveLength(0);
    pending.reject(new Error("old read failed"));
    await read;
    expect(x.jobs.count).toBe(0);
    expect(x.error()).toBeNull();
  },
);

it.each(kinds)(
  "closing and reopening during %s reading keeps independent task identities",
  async (kind) => {
    const x = await prepare(kind),
      old = deferred(),
      fresh = deferred();
    x.backend.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    const read = x.read();
    const id = x.jobs.running[0]?.id;
    expect(id).toBeDefined();
    x.store.closeTab(x.tab.id);
    let reopened: Promise<unknown>;
    if (kind === "history") reopened = x.h.openFileHistory("new.txt");
    else if (kind === "directory") reopened = x.r.open("revision");
    else {
      if (kind === "diff") {
        reopened = x.h.openFileHistory("new.txt");
        await vi.waitFor(() => expect(x.backend).toHaveBeenCalledTimes(2));
      } else {
        await x.r.open("revision");
        reopened = x.r.openEntry(x.r.tabs[0]!, x.r.tabs[0]!.entries[0]!);
      }
    }
    expect(x.jobs.count).toBe(2);
    const freshId = x.jobs.running.find((j) => j.id !== id)!.id;
    old.resolve(x.value);
    await read;
    expect(x.jobs.running.map((j) => j.id)).toEqual([freshId]);
    fresh.resolve(x.value);
    await reopened;
    expect(x.jobs.count).toBe(0);
  },
);

it("finishes the history task before waiting for the selected revision diff", async () => {
  const h = useHistoryStore(),
    jobs = useJobsStore(),
    history = deferred(),
    detail = deferred();
  m.fileHistory.mockReturnValueOnce(history.promise);
  m.diffFileAt.mockReturnValueOnce(detail.promise);
  const read = h.openFileHistory("new.txt");
  expect(jobs.running[0]?.title).toContain("history.readingHistory");
  history.resolve(page);
  await vi.waitFor(() => expect(m.diffFileAt).toHaveBeenCalledOnce());
  expect(h.tabs[0]?.loading).toBe(false);
  expect(jobs.running).toHaveLength(1);
  expect(jobs.running[0]?.title).toContain("history.readingDiff");
  detail.resolve(diff);
  await read;
  expect(jobs.count).toBe(0);
});

it.each(["diff", "directory", "file"] as const)(
  "repeated %s activation does not add duplicate reads or jobs",
  async (kind) => {
    const x = await prepare(kind),
      pending = deferred();
    x.backend.mockReturnValueOnce(pending.promise);
    const read = x.read();
    for (let i = 0; i < 5; i++) await x.read();
    expect(x.jobs.count).toBe(1);
    expect(x.backend).toHaveBeenCalledOnce();
    pending.resolve(x.value);
    await read;
    expect(x.jobs.count).toBe(0);
  },
);

it.each(kinds)("settles the outstanding %s task after its store is disposed", async (kind) => {
  const x = await prepare(kind),
    pending = deferred();
  x.backend.mockReturnValueOnce(pending.promise);
  const read = x.read();
  x.store.$dispose();
  expect(x.jobs.count).toBe(1);
  await x.read();
  expect(x.backend).toHaveBeenCalledOnce();
  pending.reject(new Error("disposed read"));
  await read;
  expect(x.jobs.count).toBe(0);
  expect(x.error()).toBeNull();
});

it("tracks a later history page once and finishes on a rejected boundary", async () => {
  const h = useHistoryStore(),
    jobs = useJobsStore(),
    pending = deferred();
  m.fileHistory.mockResolvedValueOnce({ ...page, truncated: true });
  await h.openFileHistory("new.txt");
  const tab = h.tabs[0]!,
    selected = tab.diff;
  m.fileHistory.mockReturnValueOnce(pending.promise);
  const read = h.load(tab, false);
  await h.load(tab, false);
  expect(jobs.count).toBe(1);
  expect(m.fileHistory).toHaveBeenCalledTimes(2);
  pending.resolve({ commits: [commits[0]], truncated: false, nextOffset: 2 });
  await read;
  expect(jobs.count).toBe(0);
  expect(tab.error).toContain("history.historyChanged");
  expect(tab.diff).toBe(selected);
});
