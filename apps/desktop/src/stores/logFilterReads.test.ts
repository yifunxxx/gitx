import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia, type Pinia } from "pinia";
import { reactive } from "vue";
import { useLogStore } from "./logStore";
import { useJobsStore } from "./jobsStore";

const m = vi.hoisted(() => ({
  ws: {} as any,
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

it.each([false, true])(
  "shares the active foreground query including opening ownership=%s",
  async (taskOwned) => {
    const pending = deferred();
    m.backend.logQuery.mockReturnValue(pending.promise);
    const log = useLogStore();
    const first = log.load(true, false, { taskOwned });
    const repeated = [log.applyFilters(), log.applyFilters()];
    const reads = m.backend.logQuery.mock.calls.length;
    const tasks = useJobsStore().count;
    pending.resolve(page("result"));
    await Promise.all([first, ...repeated]);
    expect(reads).toBe(1);
    expect(tasks).toBe(taskOwned ? 0 : 1);
    expect(log.selectedSha).toBe("result");
    await vi.waitFor(() => expect(useJobsStore().count).toBe(0));
  },
);

it("does not invalidate pending results when equivalent filters are republished", async () => {
  const pending = deferred();
  m.backend.logQuery.mockReturnValue(pending.promise);
  const log = useLogStore();
  log.setTextFilter("message");
  log.setAuthorFilter("QA");
  log.setPathsFilter(["file.ts"]);
  log.setRevisions(["main"]);
  const first = log.applyFilters();
  log.setTextFilter("message");
  log.setAuthorFilter("QA");
  log.setPathsFilter(["file.ts"]);
  log.setRevisions(["main"]);
  log.setDatePreset("all");
  log.setOrder("date");
  const loading = log.loading;
  const second = log.applyFilters();
  const reads = m.backend.logQuery.mock.calls.length;
  pending.resolve(page("same query"));
  await Promise.all([first, second]);
  expect(loading).toBe(true);
  expect(reads).toBe(1);
  expect(log.selectedSha).toBe("same query");
});

it.each([
  "text",
  "regex",
  "matchCase",
  "authors",
  "paths",
  "revisions",
  "since",
  "until",
  "firstParent",
  "noMerges",
  "order",
] as const)("replaces an active query after an in-place %s change", async (key) => {
  const old = deferred();
  const current = deferred();
  m.backend.logQuery.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  const log = useLogStore();
  const first = log.applyFilters();
  const values = {
    text: "new",
    regex: true,
    matchCase: true,
    authors: ["QA"],
    paths: ["a"],
    revisions: ["main"],
    since: "7.days",
    until: "2026-01-01",
    firstParent: true,
    noMerges: true,
    order: "topo",
  };
  if (key === "authors" || key === "paths" || key === "revisions")
    log.filters[key]!.push(...values[key]);
  else Object.assign(log.filters, { [key]: values[key] });
  const second = log.applyFilters();
  expect(m.backend.logQuery).toHaveBeenCalledTimes(2);
  old.resolve(page("old"));
  await first;
  expect(log.loading).toBe(true);
  expect(log.commits).toEqual([]);
  current.resolve(page("new"));
  await second;
  expect(log.selectedSha).toBe("new");
});

it("does not reuse an obsolete request after filters change away and back in one tick", async () => {
  const old = deferred();
  const current = deferred();
  m.backend.logQuery.mockReturnValueOnce(old.promise).mockReturnValue(current.promise);
  const log = useLogStore();
  const first = log.applyFilters();
  log.setTextFilter("temporary");
  log.setTextFilter("");
  const second = log.applyFilters();
  const third = log.applyFilters();
  const reads = m.backend.logQuery.mock.calls.length;
  old.reject(new Error("obsolete"));
  await first;
  expect(log.error).toBeNull();
  expect(log.loading).toBe(true);
  current.resolve(page("fresh"));
  await Promise.all([second, third]);
  expect(reads).toBe(2);
  expect(log.selectedSha).toBe("fresh");
});

it.each(["path", "reopen", "repoId"])(
  "starts a new read after repository %s changes",
  async (kind) => {
    const old = deferred();
    const current = deferred();
    m.backend.logQuery.mockReturnValueOnce(old.promise).mockReturnValue(current.promise);
    const log = useLogStore();
    const first = log.applyFilters();
    if (kind === "path") m.ws.repoPath = "B";
    else if (kind === "reopen") m.ws.generation++;
    else m.ws.repoId = "new-id";
    const second = log.applyFilters();
    const third = log.applyFilters();
    const reads = m.backend.logQuery.mock.calls.length;
    old.resolve(page("old"));
    await first;
    expect(log.loading).toBe(true);
    current.resolve(page("new repository"));
    await Promise.all([second, third]);
    expect(reads).toBe(2);
    expect(log.selectedSha).toBe("new repository");
  },
);

it("keeps explicit reload fresh and joins that replacement on the next Apply", async () => {
  const old = deferred();
  const current = deferred();
  m.backend.logQuery.mockReturnValueOnce(old.promise).mockReturnValue(current.promise);
  const log = useLogStore();
  const first = log.applyFilters();
  const refresh = log.load();
  const apply = log.applyFilters();
  const reads = m.backend.logQuery.mock.calls.length;
  old.resolve(page("old"));
  await first;
  current.resolve(page("refreshed"));
  await Promise.all([refresh, apply]);
  expect(reads).toBe(2);
  expect(log.selectedSha).toBe("refreshed");
});

it.each([false, true])(
  "releases settled work and allows another Apply after failure=%s",
  async (failure) => {
    const first = deferred();
    const next = deferred();
    m.backend.logQuery.mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise);
    const log = useLogStore();
    const initial = log.applyFilters();
    if (failure) first.reject(new Error("retry me"));
    else first.resolve(page("old"));
    await initial;
    const retry = log.applyFilters();
    expect(m.backend.logQuery).toHaveBeenCalledTimes(2);
    next.resolve(page("new"));
    await retry;
    expect(log.error).toBeNull();
    expect(log.selectedSha).toBe("new");
  },
);

it("does not join a background refresh or keep a request alive after disposal", async () => {
  const old = deferred();
  const current = deferred();
  m.backend.logQuery.mockReturnValueOnce(old.promise).mockReturnValue(current.promise);
  const log = useLogStore();
  const background = log.load(true, true);
  const query = log.applyFilters();
  expect(m.backend.logQuery).toHaveBeenCalledTimes(2);
  log.$dispose();
  await log.applyFilters();
  expect(m.backend.logQuery).toHaveBeenCalledTimes(2);
  old.resolve(page("old"));
  current.resolve(page("disposed"));
  await Promise.all([background, query]);
  expect(log.commits).toEqual([]);
  expect(useJobsStore().count).toBe(0);
});
