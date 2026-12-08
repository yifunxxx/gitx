import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia, type Pinia } from "pinia";
import { reactive } from "vue";
import { flushPromises } from "@vue/test-utils";
import { useLogStore } from "./logStore";
import { useJobsStore } from "./jobsStore";

const m = vi.hoisted(() => ({
  ws: {} as any,
  toast: vi.fn(),
  backend: {
    logQuery: vi.fn(),
    logLocate: vi.fn(),
    logCommitDetails: vi.fn(),
    logChangedFiles: vi.fn(),
    logIndexStatus: vi.fn(),
  },
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m.backend }));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("@/composables/useToast", () => ({ toast: m.toast }));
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
const page = (sha: string) => ({ commits: [row(sha)], nextOffset: 1, truncated: false });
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
  m.backend.logQuery.mockResolvedValue(page("default"));
  m.backend.logCommitDetails.mockImplementation(async ({ sha }) => row(sha));
  m.backend.logChangedFiles.mockResolvedValue([]);
  m.backend.logIndexStatus.mockResolvedValue(null);
});
afterEach(() => disposePinia(pinia));

it.each(["filters", "refresh", "go-to", "path", "reopen", "repoId", "not-repo", "dispose"])(
  "releases first and repeated Apply callers on %s before the real read ends",
  async (kind) => {
    const old = deferred(),
      next = deferred(),
      log = useLogStore();
    m.backend.logQuery.mockReturnValueOnce(old.promise).mockReturnValue(next.promise);
    m.backend.logLocate.mockReturnValue(next.promise);
    let finished = 0;
    const first = log.applyFilters().then((current) => {
      finished++;
      return current();
    });
    const repeated = log.applyFilters().then((current) => {
      finished++;
      return current();
    });
    let replacement: Promise<unknown> | undefined;
    if (kind === "filters") log.setTextFilter("new");
    if (kind === "refresh") replacement = log.load();
    if (kind === "go-to") replacement = log.goToHashOrRef("target");
    if (kind === "path") m.ws.repoPath = "B";
    if (kind === "reopen") m.ws.generation++;
    if (kind === "repoId") m.ws.repoId = "reopened";
    if (kind === "not-repo") m.ws.isRepo = false;
    if (kind === "dispose") log.$dispose();
    await flushPromises();
    const early = { finished, loading: log.loading, jobs: useJobsStore().count };
    old.reject(new Error("obsolete failure"));
    expect(await Promise.all([first, repeated])).toEqual([false, false]);
    expect(log.error).toBeNull();
    expect(log.commits).toEqual([]);
    next.resolve(kind === "go-to" ? { sha: "target", offset: null } : page("fresh"));
    await replacement;
    await flushPromises();
    expect(early).toEqual({ finished: 2, loading: kind === "refresh", jobs: replacement ? 2 : 1 });
    expect(useJobsStore().count).toBe(0);
  },
);

it.each([false, true])(
  "keeps explicit load ownership until real completion, taskOwned=%s",
  async (taskOwned) => {
    const pending = deferred(),
      log = useLogStore();
    m.backend.logQuery.mockReturnValue(pending.promise);
    let ownerFinished = false,
      applyFinished = false;
    const owner = log.load(true, false, { taskOwned }).then(() => {
      ownerFinished = true;
    });
    const apply = log.applyFilters().then((current) => {
      applyFinished = true;
      return current();
    });
    m.ws.generation++;
    await flushPromises();
    const early = {
      ownerFinished,
      applyFinished,
      jobs: useJobsStore().count,
      loading: log.loading,
    };
    pending.resolve(page("old"));
    await owner;
    expect(await apply).toBe(false);
    expect(early).toEqual({
      ownerFinished: false,
      applyFinished: true,
      jobs: taskOwned ? 0 : 1,
      loading: false,
    });
    expect(ownerFinished).toBe(true);
    expect(log.commits).toEqual([]);
  },
);

it.each(
  ["foreground", "background", "more", "previous"].flatMap((stage) =>
    ["reopen", "repoId", "not-repo"].flatMap((kind) =>
      [false, true].map((failure) => ({ stage, kind, failure })),
    ),
  ),
)(
  "ignores obsolete $stage results after $kind, failure=$failure",
  async ({ stage, kind, failure }) => {
    const pending = deferred(),
      log = useLogStore();
    log.commits = [row("kept")];
    log.startOffset = stage === "previous" ? 1 : 0;
    log.truncated = true;
    m.backend.logLocate.mockResolvedValue({ sha: "kept", offset: 1 });
    m.backend.logQuery.mockReturnValue(pending.promise);
    const operation =
      stage === "previous"
        ? log.loadPrevious()
        : log.load(stage !== "more", stage === "background");
    await flushPromises();
    if (kind === "reopen") m.ws.generation++;
    if (kind === "repoId") m.ws.repoId = "reopened";
    if (kind === "not-repo") m.ws.isRepo = false;
    const busy = [log.loading, log.loadingMore, log.loadingPrevious];
    if (failure) pending.reject(new Error("obsolete failure"));
    else
      pending.resolve({
        commits: stage === "previous" ? [row("late"), row("kept")] : [row("kept"), row("late")],
        nextOffset: 2,
        truncated: false,
      });
    await operation;
    await flushPromises();
    expect(busy).toEqual([false, false, false]);
    expect(log.commits.map((c) => c.sha)).toEqual(["kept"]);
    expect(log.error).toBeNull();
    expect(m.toast).not.toHaveBeenCalled();
    expect(useJobsStore().count).toBe(0);
  },
);

it.each([false, true])(
  "keeps the replacement shared wait after an obsolete failure=%s",
  async (failure) => {
    const old = deferred(),
      next = deferred(),
      log = useLogStore();
    m.backend.logQuery.mockReturnValueOnce(old.promise).mockReturnValue(next.promise);
    let oldFinished = false,
      newFinished = false;
    const first = log.applyFilters().then((current) => {
      oldFinished = true;
      return current();
    });
    log.setTextFilter("new");
    const second = log.applyFilters().then((current) => {
      newFinished = true;
      return current;
    });
    await flushPromises();
    const early = { oldFinished, newFinished, loading: log.loading, jobs: useJobsStore().count };
    if (failure) old.reject(new Error("obsolete"));
    else old.resolve(page("old"));
    expect(await first).toBe(false);
    const repeated = log.applyFilters();
    const reads = m.backend.logQuery.mock.calls.length;
    expect(log.loading).toBe(true);
    expect(log.error).toBeNull();
    next.resolve(page("fresh"));
    const current = await second;
    expect(current()).toBe(true);
    expect((await repeated)()).toBe(true);
    expect(early).toEqual({ oldFinished: true, newFinished: false, loading: true, jobs: 2 });
    expect(reads).toBe(2);
    expect(log.selectedSha).toBe("fresh");
  },
);

it.each(["selection", "skipped-loads"])(
  "keeps a valid history read and waiting callers during %s",
  async (kind) => {
    const pending = deferred(),
      log = useLogStore();
    log.commits = [row("kept")];
    m.backend.logQuery.mockReturnValue(pending.promise);
    let finished = false;
    const apply = log.applyFilters().then((current) => {
      finished = true;
      return current;
    });
    if (kind === "selection") await log.select("kept");
    else await Promise.all([log.load(true, true), log.loadMore(), log.loadPrevious()]);
    await flushPromises();
    const early = { finished, loading: log.loading, jobs: useJobsStore().count };
    pending.resolve(page("kept"));
    const current = await apply;
    await flushPromises();
    expect(early).toEqual({ finished: false, loading: true, jobs: 1 });
    expect(current()).toBe(kind !== "selection");
    expect(m.backend.logQuery).toHaveBeenCalledTimes(1);
    expect(log.selectedSha).toBe("kept");
    expect(useJobsStore().count).toBe(0);
  },
);
