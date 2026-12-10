import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia, type Pinia } from "pinia";
import { reactive } from "vue";
import { useLogStore } from "./logStore";
import { useJobsStore } from "./jobsStore";

const m = vi.hoisted(() => ({
  ws: {} as any,
  backend: {
    logCommitDetails: vi.fn(),
    logChangedFiles: vi.fn(),
    logQuery: vi.fn(),
    logLocate: vi.fn(),
    logIndexStatus: vi.fn(),
  },
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m.backend }));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn() }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));

function deferred() {
  let resolve!: (value: any) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<any>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const row = (sha: string) => ({
  sha,
  shortSha: sha,
  parents: [],
  refs: [],
  subject: sha,
  author: "QA",
  authorEmail: "qa@example.invalid",
  authorTime: 1,
  graph: { lane: 0, edges: [], color: 0 },
});
let pinia: Pinia;
beforeEach(() => {
  vi.resetAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
  m.ws = reactive({
    repoPath: "A",
    repoId: "A",
    isRepo: true,
    generation: 1,
    navigationToken() {
      return this.generation;
    },
  });
  m.backend.logCommitDetails.mockImplementation(async ({ sha }) => row(sha));
  m.backend.logChangedFiles.mockResolvedValue([{ path: "file.txt", status: "M" }]);
  m.backend.logIndexStatus.mockResolvedValue(null);
  useLogStore().commits = ["a", "b", "c"].map(row);
});
afterEach(() => disposePinia(pinia));

it("keeps loaded details and files visible when the focused commit is clicked again", async () => {
  const log = useLogStore();
  await log.select("a");
  const details = log.details;
  const files = log.changedFiles;
  const selection = log.select("a");
  const visible = log.details;
  const visibleFiles = log.changedFiles;
  const loading = log.detailsLoading;
  await selection;
  expect(visible).toBe(details);
  expect(visibleFiles).toBe(files);
  expect(loading).toBe(false);
  expect(m.backend.logCommitDetails).toHaveBeenCalledOnce();
  expect(m.backend.logChangedFiles).toHaveBeenCalledOnce();
});

it("dispatches only the latest selection when several arrive before the native reads start", async () => {
  const log = useLogStore();
  const begin = vi.spyOn(useJobsStore(), "begin");
  await Promise.all(["a", "b", "c", "c"].map((sha) => log.select(sha)));
  expect(m.backend.logCommitDetails).toHaveBeenCalledExactlyOnceWith({ path: "A", sha: "c" });
  expect(m.backend.logChangedFiles).toHaveBeenCalledExactlyOnceWith({ path: "A", sha: "c" });
  expect(begin).toHaveBeenCalledOnce();
  expect(log.details?.sha).toBe("c");
  expect(useJobsStore().count).toBe(0);
});

it("skips intermediate selections during a burst without blocking the final read on old jobs", async () => {
  vi.useFakeTimers();
  try {
    const first = deferred();
    const second = deferred();
    m.backend.logChangedFiles.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const log = useLogStore();
    const a = log.select("a");
    await Promise.resolve();
    const b = log.select("b");
    await Promise.resolve();
    expect(useJobsStore().count).toBe(2);
    const skipped = log.select("c");
    await vi.advanceTimersByTimeAsync(10);
    const latest = log.select("a");
    expect(log.selectedSha).toBe("a");
    expect(log.detailsLoading).toBe(true);
    await vi.runAllTimersAsync();
    await latest;
    expect(m.backend.logCommitDetails.mock.calls.map(([req]) => req.sha)).toEqual(["a", "b", "a"]);
    expect(m.backend.logChangedFiles.mock.calls.map(([req]) => req.sha)).toEqual(["a", "b", "a"]);
    expect(log.details?.sha).toBe("a");
    // A deliberate click dispatches immediately even while the first two jobs are slow.
    await vi.advanceTimersByTimeAsync(100);
    await log.select("c");
    expect(log.details?.sha).toBe("c");
    first.resolve([]);
    second.resolve([]);
    await Promise.all([a, b, skipped]);
    await vi.advanceTimersByTimeAsync(0);
    expect(useJobsStore().count).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("skips both queued detail reads if the workspace changes before dispatch", async () => {
  const log = useLogStore();
  const begin = vi.spyOn(useJobsStore(), "begin");
  const request = log.select("a");
  m.ws.repoPath = "B";
  await request;
  await vi.waitFor(() => expect(useJobsStore().count).toBe(0));
  expect(m.backend.logCommitDetails).not.toHaveBeenCalled();
  expect(m.backend.logChangedFiles).not.toHaveBeenCalled();
  expect(begin).not.toHaveBeenCalled();
  expect(log.details).toBeNull();
});

it("shares a pending read and one queue entry across repeated selections", async () => {
  const pending = deferred();
  m.backend.logCommitDetails.mockReturnValue(pending.promise);
  const log = useLogStore();
  const requests = Array.from({ length: 20 }, () => log.select("a"));
  await Promise.resolve();
  const tasks = useJobsStore().count;
  pending.resolve(row("a"));
  await Promise.all(requests);
  expect(tasks).toBe(1);
  expect(m.backend.logCommitDetails).toHaveBeenCalledOnce();
  expect(m.backend.logChangedFiles).toHaveBeenCalledOnce();
  expect(log.details?.sha).toBe("a");
  expect(log.detailsLoading).toBe(false);
  await vi.waitFor(() => expect(useJobsStore().count).toBe(0));
});

it("collapses a range and resets its anchor without rereading the unchanged focus", async () => {
  const log = useLogStore();
  await log.select("a");
  await log.select("c", false, true);
  const details = log.details;
  await log.select("c");
  expect(log.selectedShas).toEqual(["c"]);
  expect(log.details).toBe(details);
  expect(m.backend.logCommitDetails).toHaveBeenCalledTimes(2);
  await log.select("b", false, true);
  expect(log.selectedShas).toEqual(["b", "c"]);
});

it("removes a different selected row without clearing or reloading the focused details", async () => {
  const log = useLogStore();
  await log.select("a");
  await log.select("b", true);
  const details = log.details;
  await log.select("a", true);
  expect(log.selectedSha).toBe("b");
  expect(log.selectedShas).toEqual(["b"]);
  expect(log.details).toBe(details);
  expect(m.backend.logCommitDetails).toHaveBeenCalledTimes(2);
});

it("preserves a pending focused read when a range collapses to that same commit", async () => {
  const log = useLogStore();
  await log.select("a");
  const pending = deferred();
  m.backend.logCommitDetails.mockReturnValue(pending.promise);
  const range = log.select("c", false, true);
  const single = log.select("c");
  pending.resolve(row("c"));
  await Promise.all([range, single]);
  expect(log.selectedShas).toEqual(["c"]);
  expect(log.details?.sha).toBe("c");
  expect(m.backend.logCommitDetails).toHaveBeenCalledTimes(2);
});

it.each([false, true])(
  "a repeated click still cancels a previous go-to (details pending: %s)",
  async (pendingDetails) => {
    const log = useLogStore();
    const details = deferred();
    if (pendingDetails) m.backend.logCommitDetails.mockReturnValue(details.promise);
    const first = log.select("a");
    if (!pendingDetails) await first;
    const location = deferred();
    m.backend.logLocate.mockReturnValue(location.promise);
    const navigation = log.goToHashOrRef("b");
    const second = log.select("a");
    location.resolve({ sha: "b", offset: 1 });
    details.resolve(row("a"));
    await Promise.all([first, second, navigation]);
    expect(log.selectedSha).toBe("a");
    expect(log.details?.sha).toBe("a");
    expect(m.backend.logQuery).not.toHaveBeenCalled();
    expect(m.backend.logCommitDetails).toHaveBeenCalledOnce();
  },
);

it("allows a click to retry failed details for the same commit", async () => {
  const log = useLogStore();
  m.backend.logCommitDetails.mockRejectedValueOnce(new Error("unavailable"));
  await expect(log.select("a")).rejects.toThrow("unavailable");
  await log.select("a");
  expect(log.detailsError).toBeNull();
  expect(log.details?.sha).toBe("a");
  expect(m.backend.logCommitDetails).toHaveBeenCalledTimes(2);
});

it("waits for both reads, reports a shared failure once, and allows a fresh retry", async () => {
  const log = useLogStore();
  const pending = deferred();
  m.backend.logChangedFiles.mockReturnValue(pending.promise);
  const first = log.select("a").catch((error) => error.message);
  const repeated = log.select("a");
  const repeatedResult = repeated.catch((error) => error.message);
  let joined = false;
  void repeatedResult.then(() => {
    joined = true;
  });
  await Promise.resolve();
  expect(joined).toBe(false);
  expect(log.detailsLoading).toBe(true);
  pending.reject(new Error("files unavailable"));
  expect(await first).toBe("files unavailable");
  expect(await repeatedResult).toBeUndefined();
  expect(log.detailsError).toBe("files unavailable");
  m.backend.logChangedFiles.mockResolvedValue([]);
  await log.retryDetails();
  expect(log.details?.sha).toBe("a");
  expect(log.detailsError).toBeNull();
  expect(m.backend.logChangedFiles).toHaveBeenCalledTimes(2);
});

it.each([false, true])(
  "does not reuse details after same-path navigation (pending: %s)",
  async (pending) => {
    const log = useLogStore();
    const old = deferred();
    if (pending) m.backend.logCommitDetails.mockReturnValueOnce(old.promise);
    const first = log.select("a");
    await vi.waitFor(() => expect(m.backend.logCommitDetails).toHaveBeenCalledOnce());
    if (!pending) await first;
    m.ws.generation++;
    await log.select("a");
    old.resolve({ ...row("a"), subject: "stale" });
    await first;
    expect(log.details?.subject).toBe("a");
    expect(m.backend.logCommitDetails).toHaveBeenCalledTimes(2);
  },
);

it("starts a new read after A to B to A and ignores the earlier shared request", async () => {
  const log = useLogStore();
  const old = deferred();
  m.backend.logCommitDetails.mockReturnValueOnce(old.promise);
  const first = log.select("a");
  const repeated = log.select("a");
  await vi.waitFor(() => expect(m.backend.logCommitDetails).toHaveBeenCalledOnce());
  await log.select("b");
  await log.select("a");
  old.resolve({ ...row("a"), subject: "stale" });
  await Promise.all([first, repeated]);
  expect(log.details?.subject).toBe("a");
  expect(m.backend.logCommitDetails).toHaveBeenCalledTimes(3);
});

it("keeps a newer selection and its job when a shared old read finishes", async () => {
  const log = useLogStore();
  const old = deferred();
  const latest = deferred();
  m.backend.logCommitDetails.mockImplementation(({ sha }) =>
    sha === "a" ? old.promise : latest.promise,
  );
  const first = log.select("a");
  const repeated = log.select("a");
  await vi.waitFor(() => expect(m.backend.logCommitDetails).toHaveBeenCalledOnce());
  const second = log.select("b");
  old.reject(new Error("old error"));
  await Promise.all([first, repeated]);
  expect(log.selectedSha).toBe("b");
  expect(log.detailsLoading).toBe(true);
  expect(log.detailsError).toBeNull();
  expect(useJobsStore().count).toBe(1);
  latest.resolve(row("b"));
  await second;
  expect(log.details?.sha).toBe("b");
});

it.each(["deselect", "repository", "reload", "dispose"])(
  "invalidates shared reads on %s",
  async (change) => {
    const log = useLogStore();
    const pending = deferred();
    m.backend.logCommitDetails.mockReturnValue(pending.promise);
    const first = log.select("a");
    const repeated = log.select("a");
    await vi.waitFor(() => expect(m.backend.logCommitDetails).toHaveBeenCalledOnce());
    if (change === "deselect") await log.select("a", true);
    else if (change === "repository") m.ws.repoPath = "B";
    else if (change === "dispose") log.$dispose();
    else {
      m.backend.logQuery.mockResolvedValue({ commits: [], nextOffset: 0, truncated: false });
      await log.load();
    }
    pending.resolve(row("a"));
    await Promise.all([first, repeated]);
    expect(log.details).toBeNull();
    expect(log.changedFiles).toEqual([]);
    expect(log.detailsLoading).toBe(false);
    expect(m.backend.logCommitDetails).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(useJobsStore().count).toBe(0));
  },
);

it("reuses successful empty changed-file results", async () => {
  const log = useLogStore();
  m.backend.logChangedFiles.mockResolvedValue([]);
  await log.select("a");
  await log.select("a");
  expect(log.details?.sha).toBe("a");
  expect(log.changedFiles).toEqual([]);
  expect(m.backend.logChangedFiles).toHaveBeenCalledOnce();
});
