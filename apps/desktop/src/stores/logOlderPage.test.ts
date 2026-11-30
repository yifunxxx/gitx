import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia, type Pinia } from "pinia";
import { reactive } from "vue";
import { flushPromises } from "@vue/test-utils";
import { useLogStore } from "./logStore";
import { useJobsStore } from "./jobsStore";
import type { LogCommit, LogPage } from "@/lib/backend";

const mocks = vi.hoisted(() => ({
  backend: {
    logQuery: vi.fn(),
    logLocate: vi.fn(),
    logCommitDetails: vi.fn(),
    logChangedFiles: vi.fn(),
    logIndexStatus: vi.fn(),
  },
  toast: vi.fn(),
}));
let workspace: ReturnType<typeof makeWorkspace>;
const makeWorkspace = () =>
  reactive({
    repoPath: "A",
    repoId: "A",
    isRepo: true,
    generation: 1,
    navigationToken() {
      return this.generation;
    },
  });
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks.backend }));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => workspace }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock("@/composables/useToast", () => ({ toast: mocks.toast }));

const row = (sha: string): LogCommit => ({
  sha,
  shortSha: sha,
  subject: sha,
  parents: [],
  refs: [],
  author: "QA",
  authorEmail: "qa@example.invalid",
  authorTime: 1,
  graph: { lane: 0, edges: [], color: 0 },
});
const initial = Array.from({ length: 500 }, (_, i) => row(String(i)));
let history: LogCommit[];
let pinia: Pinia;
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
};
function query({ offset, limit }: { offset: number; limit: number }): LogPage {
  return {
    commits: history.slice(offset, offset + limit),
    nextOffset: Math.min(history.length, offset + limit),
    truncated: offset + limit < history.length,
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
  workspace = makeWorkspace();
  history = [...initial];
  mocks.backend.logQuery.mockImplementation(async (request) => query(request));
  mocks.backend.logLocate.mockImplementation(async ({ revision }) => {
    const offset = history.findIndex((c) => c.sha === revision);
    return { sha: revision, offset: offset < 0 ? null : offset };
  });
  mocks.backend.logCommitDetails.mockResolvedValue(null);
  mocks.backend.logChangedFiles.mockResolvedValue([]);
  mocks.backend.logIndexStatus.mockResolvedValue(null);
});
afterEach(() => disposePinia(pinia));

async function distantWindow() {
  const log = useLogStore();
  await log.goToHashOrRef("250");
  await flushPromises();
  expect(log.commits.map((c) => c.sha)).toEqual(initial.slice(200, 350).map((c) => c.sha));
  mocks.backend.logQuery.mockClear();
  mocks.backend.logLocate.mockClear();
  return log;
}

it.each(["insert", "remove", "replace", "empty"])(
  "rejects history changing after the older boundary was relocated: %s",
  async (change) => {
    const log = await distantWindow();
    const before = log.commits;
    const location = deferred<{ sha: string; offset: number }>();
    history.unshift(row("first-new"));
    mocks.backend.logLocate.mockReturnValueOnce(location.promise);
    const request = log.loadMore();
    await flushPromises();
    expect(mocks.backend.logLocate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ revision: "349" }),
    );
    if (change === "insert") history.unshift(row("second-new"));
    else if (change === "remove") history.splice(0, 2);
    else if (change === "replace") history[350] = row("replacement");
    else history = [];
    location.resolve({ sha: "349", offset: 350 });
    await request;
    expect(log.commits).toBe(before);
    expect(log.startOffset).toBe(200);
    expect(log.truncated).toBe(true);
    expect(log.selectedShas).toEqual(["250"]);
    expect(log.loadingMore).toBe(false);
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ description: "log.historyChanged" }),
    );
    expect(useJobsStore().count).toBe(0);
    history = [...initial];
    mocks.backend.logQuery.mockClear();
    await log.loadMore();
    expect(mocks.backend.logQuery.mock.calls[0]![0].offset).toBe(349);
    expect(log.commits.map((c) => c.sha)).toEqual(initial.slice(200, 450).map((c) => c.sha));
  },
);

it("reads a stable relocated page without missing commits and continues from its verified offset", async () => {
  const log = await distantWindow();
  history.unshift(row("new"));
  await log.loadMore();
  expect(log.startOffset).toBe(201);
  expect(log.commits.map((c) => c.sha)).toEqual(initial.slice(200, 450).map((c) => c.sha));
  expect(log.selectedShas).toEqual(["250"]);
  expect(mocks.toast).not.toHaveBeenCalled();
  mocks.backend.logQuery.mockClear();
  await log.loadMore();
  expect(mocks.backend.logQuery.mock.calls[0]![0].offset).toBe(450);
  expect(log.commits.map((c) => c.sha)).toEqual(initial.slice(200).map((c) => c.sha));
  expect(log.truncated).toBe(false);
});

it("retries the changed history from the old window and keeps the selection anchor", async () => {
  const log = await distantWindow();
  await log.select("255", false, true);
  history.unshift(row("first-new"), row("second-new"));
  mocks.backend.logLocate.mockResolvedValueOnce({ sha: "349", offset: 350 });
  await log.loadMore();
  expect(mocks.toast).toHaveBeenCalledOnce();
  await log.loadMore();
  expect(log.commits.map((c) => c.sha)).toEqual(initial.slice(200, 450).map((c) => c.sha));
  expect(log.startOffset).toBe(202);
  expect(log.selectedShas).toEqual(["250", "251", "252", "253", "254", "255"]);
  await log.select("252", false, true);
  expect(log.selectedShas).toEqual(["250", "251", "252"]);
});

it("publishes the relocated offset even when the verified boundary is the end of history", async () => {
  const log = await distantWindow();
  history = [row("new"), ...initial.slice(0, 350)];
  const before = log.commits;
  await log.loadMore();
  expect(log.commits).toBe(before);
  expect(log.startOffset).toBe(201);
  expect(log.truncated).toBe(false);
  expect(mocks.toast).not.toHaveBeenCalled();
  history = [row("new"), ...initial];
  log.truncated = true;
  mocks.backend.logQuery.mockClear();
  await log.loadMore();
  expect(mocks.backend.logQuery.mock.calls[0]![0].offset).toBe(350);
});

it.each(["locate", "page"])("does not continue a disposed older-page %s request", async (stage) => {
  const log = await distantWindow();
  const before = log.commits;
  history.unshift(row("new"));
  const location = deferred<{ sha: string; offset: number }>();
  const page = deferred<LogPage>();
  if (stage === "locate") mocks.backend.logLocate.mockReturnValueOnce(location.promise);
  else {
    mocks.backend.logQuery
      .mockImplementationOnce(async (request) => query(request))
      .mockReturnValueOnce(page.promise);
  }
  const request = log.loadMore();
  await flushPromises();
  log.$dispose();
  const calls = mocks.backend.logQuery.mock.calls.length;
  location.resolve({ sha: "349", offset: 350 });
  page.resolve(query(mocks.backend.logQuery.mock.lastCall![0]));
  await request;
  expect(log.commits).toBe(before);
  expect(log.startOffset).toBe(200);
  expect(mocks.backend.logQuery).toHaveBeenCalledTimes(calls);
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(useJobsStore().count).toBe(0);
});

it("does not start older-page reads or tasks after disposal", async () => {
  const log = await distantWindow();
  log.$dispose();
  await log.loadMore();
  expect(mocks.backend.logQuery).not.toHaveBeenCalled();
  expect(mocks.backend.logLocate).not.toHaveBeenCalled();
  expect(useJobsStore().count).toBe(0);
});

it("retains one task across relocation, prevents duplicate reads, and allows retry after failure", async () => {
  const log = await distantWindow();
  history.unshift(row("new"));
  const location = deferred<{ sha: string; offset: number }>();
  const page = deferred<LogPage>();
  mocks.backend.logLocate.mockReturnValueOnce(location.promise);
  mocks.backend.logQuery
    .mockImplementationOnce(async (request) => query(request))
    .mockReturnValueOnce(page.promise);
  const request = log.loadMore();
  const task = useJobsStore().running[0]!;
  expect(task.message).toBe("A");
  await flushPromises();
  await log.loadMore();
  expect(mocks.backend.logQuery).toHaveBeenCalledOnce();
  location.resolve({ sha: "349", offset: 350 });
  await flushPromises();
  expect(useJobsStore().running.map((j) => j.id)).toEqual([task.id]);
  expect(log.loadingMore).toBe(true);
  page.reject(new Error("read failed"));
  await request;
  expect(useJobsStore().count).toBe(0);
  expect(log.loadingMore).toBe(false);
  expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ description: "read failed" }));
  await log.loadMore();
  expect(log.commits.map((c) => c.sha)).toEqual(initial.slice(200, 450).map((c) => c.sha));
});

it.each(["navigation", "filter", "dispose"])(
  "ignores obsolete relocation errors after %s",
  async (change) => {
    const log = await distantWindow();
    history.unshift(row("new"));
    const pending = deferred<LogPage>();
    mocks.backend.logQuery
      .mockImplementationOnce(async (request) => query(request))
      .mockReturnValueOnce(pending.promise);
    const request = log.loadMore();
    await flushPromises();
    if (change === "navigation") workspace.generation++;
    else if (change === "filter") log.setTextFilter("other");
    else log.$dispose();
    pending.reject(new Error("obsolete failure"));
    await request;
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(useJobsStore().count).toBe(0);
  },
);

it("preserves a window whose tail no longer exists and reports the failure", async () => {
  const log = await distantWindow();
  const before = log.commits;
  history = initial.filter((c) => c.sha !== "349");
  await log.loadMore();
  expect(log.commits).toBe(before);
  expect(log.startOffset).toBe(200);
  expect(log.truncated).toBe(true);
  expect(mocks.backend.logQuery).toHaveBeenCalledOnce();
  expect(mocks.toast).toHaveBeenCalledWith(
    expect.objectContaining({ description: "log.historyChanged" }),
  );
  expect(useJobsStore().count).toBe(0);
});
