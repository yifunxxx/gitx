import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia, type Pinia } from "pinia";
import { reactive } from "vue";
import { flushPromises } from "@vue/test-utils";
import { useLogStore } from "./logStore";
import { useJobsStore } from "./jobsStore";

const m = vi.hoisted(() => ({
  ws: {} as any,
  backend: {
    logCommitDetails: vi.fn(),
    logChangedFiles: vi.fn(),
    logQuery: vi.fn(),
    logIndexStatus: vi.fn(),
  },
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m.backend }));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn() }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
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
  setActivePinia((pinia = createPinia()));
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
  m.backend.logChangedFiles.mockResolvedValue([]);
  m.backend.logQuery.mockResolvedValue({ commits: [], nextOffset: 0, truncated: false });
  m.backend.logIndexStatus.mockResolvedValue(null);
  useLogStore().commits = ["a", "b", "c"].map(row);
});
afterEach(() => disposePinia(pinia));

it.each(
  [
    "selection",
    "deselect",
    "select-all",
    "refresh",
    "path",
    "reopen",
    "repoId",
    "not-repo",
    "dispose",
  ].flatMap((kind) => [false, true].map((failure) => ({ kind, failure }))),
)(
  "releases obsolete detail callers on $kind, failure=$failure, while tracking both reads",
  async ({ kind, failure }) => {
    const details = deferred<ReturnType<typeof row>>(),
      files = deferred<[]>(),
      log = useLogStore();
    m.backend.logCommitDetails.mockReturnValueOnce(details.promise);
    m.backend.logChangedFiles.mockReturnValueOnce(files.promise);
    let finished = 0;
    const errors: unknown[] = [];
    const observe = (promise: Promise<void>) =>
      promise.then(
        () => {
          finished++;
        },
        (error) => {
          finished++;
          errors.push(error);
        },
      );
    const first = observe(log.select("a"));
    const repeat = observe(log.select("a"));
    await flushPromises();
    expect(useJobsStore().count).toBe(1);
    let replacement: Promise<void> | undefined;
    if (kind === "selection") replacement = log.select("b");
    if (kind === "deselect") replacement = log.select("a", true);
    if (kind === "select-all") replacement = log.selectAll(undefined, "b");
    if (kind === "refresh") replacement = log.load();
    if (kind === "path") m.ws.repoPath = "B";
    if (kind === "reopen") m.ws.generation++;
    if (kind === "repoId") m.ws.repoId = "replacement";
    if (kind === "not-repo") m.ws.isRepo = false;
    if (kind === "dispose") log.$dispose();
    await flushPromises();
    const early = { finished, loading: log.detailsLoading, jobs: useJobsStore().count };
    if (failure) details.reject(new Error("obsolete details"));
    else details.resolve(row("obsolete"));
    await flushPromises();
    const partialJobs = useJobsStore().count;
    files.resolve([]);
    await Promise.all([first, repeat, replacement]);
    await flushPromises();
    expect(early).toEqual({ finished: 2, loading: false, jobs: 1 });
    expect(partialJobs).toBe(1);
    expect(useJobsStore().count).toBe(0);
    expect(errors).toEqual([]);
    expect(log.detailsError).toBeNull();
    expect(log.details?.sha).not.toBe("obsolete");
    if (kind === "selection" || kind === "select-all") expect(log.details?.sha).toBe("b");
  },
);

it.each(["repeat", "same-focus-range", "same-focus-all"])(
  "preserves the valid shared request for %s",
  async (kind) => {
    const details = deferred<ReturnType<typeof row>>(),
      log = useLogStore();
    m.backend.logCommitDetails.mockReturnValueOnce(details.promise);
    let finished = 0;
    const first = log.select("a").then(() => finished++);
    const second = (
      kind === "same-focus-all"
        ? log.selectAll(undefined, "a")
        : log.select("a", false, kind === "same-focus-range")
    ).then(() => finished++);
    await flushPromises();
    const before = { finished, loading: log.detailsLoading, jobs: useJobsStore().count };
    details.resolve(row("a"));
    await Promise.all([first, second]);
    expect(before).toEqual({ finished: 0, loading: true, jobs: 1 });
    expect(m.backend.logCommitDetails).toHaveBeenCalledOnce();
    expect(log.details?.sha).toBe("a");
  },
);

it("releases a superseded retry while its actual work remains tracked", async () => {
  const log = useLogStore();
  m.backend.logCommitDetails.mockRejectedValueOnce(new Error("retry me"));
  await expect(log.select("a")).rejects.toThrow("retry me");
  const details = deferred<ReturnType<typeof row>>();
  m.backend.logCommitDetails.mockReturnValueOnce(details.promise);
  let finished = false;
  const retry = log.retryDetails().then(() => {
    finished = true;
  });
  await flushPromises();
  await log.select("b");
  const early = { finished, jobs: useJobsStore().count };
  details.reject(new Error("old retry failed"));
  await retry;
  await flushPromises();
  expect(early).toEqual({ finished: true, jobs: 1 });
  expect(log.details?.sha).toBe("b");
  expect(log.detailsError).toBeNull();
  expect(useJobsStore().count).toBe(0);
});

it.each(["reopen", "repoId", "not-repo"])(
  "invalidates completed detail cache on %s",
  async (kind) => {
    const log = useLogStore();
    await log.select("a");
    if (kind === "reopen") m.ws.generation++;
    if (kind === "repoId") m.ws.repoId = "replacement";
    if (kind === "not-repo") m.ws.isRepo = false;
    expect(log.details).toBeNull();
    expect(log.changedFiles).toEqual([]);
    expect(log.detailsLoading).toBe(false);
  },
);
