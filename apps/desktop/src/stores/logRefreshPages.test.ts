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
const initial = Array.from({ length: 2600 }, (_, i) => row(String(i)));
let history: LogCommit[];
let pinia: Pinia;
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
  mocks.backend.logCommitDetails.mockImplementation(async ({ sha }) => ({ ...row(sha), body: "" }));
  mocks.backend.logChangedFiles.mockResolvedValue([]);
  mocks.backend.logIndexStatus.mockResolvedValue(null);
});
afterEach(() => disposePinia(pinia));
async function topWindow(size = 1200) {
  const log = useLogStore();
  await log.load();
  for (let count = 100; count < size; count += 100) await log.loadMore();
  await log.select("1100");
  await log.select("1103", false, true);
  await flushPromises();
  mocks.backend.logQuery.mockClear();
  mocks.backend.logLocate.mockClear();
  return log;
}

it.each(["insert", "remove", "replace boundary", "empty", "duplicate"])(
  "keeps the complete previous snapshot when history changes between refresh pages: %s",
  async (change) => {
    const log = await topWindow();
    const before = log.commits,
      details = log.details;
    mocks.backend.logQuery.mockImplementationOnce(async (request) => {
      const page = query(request);
      if (change === "insert") history.unshift(row("new"));
      else if (change === "remove") history.shift();
      else if (change === "replace boundary") history[999] = row("replacement");
      else if (change === "duplicate") {
        history[0] = row("replacement");
        history[1000] = initial[0]!;
      } else history = [];
      return page;
    });
    await log.load(true, true);
    expect(log.commits).toBe(before);
    expect(log.details).toBe(details);
    expect(log.selectedShas).toEqual(["1100", "1101", "1102", "1103"]);
    expect(log.startOffset).toBe(0);
    expect(log.truncated).toBe(true);
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: "log.refreshFailed", description: "log.historyChanged" }),
    );
    expect(log.loading).toBe(false);
    expect(useJobsStore().count).toBe(0);
    history = [...initial];
    mocks.backend.logQuery.mockClear();
    await log.loadMore();
    expect(mocks.backend.logQuery.mock.calls[0]![0].offset).toBe(1199);
    expect(log.commits.map((c) => c.sha)).toEqual(initial.slice(0, 1300).map((c) => c.sha));
  },
);

it("publishes a stable retry with prepended commits, no duplicates, and the original selection", async () => {
  const log = await topWindow();
  mocks.backend.logQuery.mockImplementationOnce(async (request) => {
    const page = query(request);
    history.unshift(row("new"));
    return page;
  });
  await log.load(true, true);
  expect(mocks.toast).toHaveBeenCalledOnce();
  await log.load(true, true);
  expect(log.commits.map((c) => c.sha)).toEqual(history.slice(0, 1201).map((c) => c.sha));
  expect(log.selectedShas).toEqual(["1100", "1101", "1102", "1103"]);
  await log.select("1102", false, true);
  expect(log.selectedShas).toEqual(["1100", "1101", "1102"]);
});

it.each(["insert", "remove", "replace", "empty"])(
  "checks the relocated first row after %s",
  async (change) => {
    const log = useLogStore();
    await log.goToHashOrRef("1250");
    await flushPromises();
    const before = log.commits,
      details = log.details;
    mocks.backend.logLocate.mockImplementationOnce(async ({ revision }) => {
      const offset = 1200;
      if (change === "insert") history.unshift(row("new"));
      else if (change === "remove") history.shift();
      else if (change === "replace") history[1200] = row("replacement");
      else history = [];
      return { sha: revision, offset };
    });
    await log.load(true, true);
    expect(log.commits).toBe(before);
    expect(log.details).toBe(details);
    expect(log.startOffset).toBe(1200);
    expect(log.selectedSha).toBe("1250");
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ description: "log.historyChanged" }),
    );
  },
);

it("validates an anchor at offset 1000 across the page limit", async () => {
  const log = await topWindow();
  history = [...Array.from({ length: 1000 }, (_, i) => row(`new-${i}`)), ...initial];
  await log.load(true, true);
  expect(log.commits.map((c) => c.sha)).toEqual(history.slice(0, 2200).map((c) => c.sha));
  expect(log.selectedSha).toBe("1103");
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(mocks.backend.logQuery.mock.calls.every(([r]) => r.limit <= 1000)).toBe(true);
});

it("rejects a newly shifted anchor that was just beyond the first page", async () => {
  const log = await topWindow();
  const before = log.commits;
  history = [...Array.from({ length: 1000 }, (_, i) => row(`new-${i}`)), ...initial];
  mocks.backend.logLocate.mockImplementationOnce(async ({ revision }) => {
    history.unshift(row("another-new"));
    return { sha: revision, offset: 1000 };
  });
  await log.load(true, true);
  expect(log.commits).toBe(before);
  expect(mocks.toast).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ description: "log.historyChanged" }),
  );
});

it("does not publish two successful chunks if the third chunk has a shifted boundary", async () => {
  const log = await topWindow(2400);
  const before = log.commits;
  mocks.backend.logQuery
    .mockImplementationOnce(async (request) => query(request))
    .mockImplementationOnce(async (request) => {
      const page = query(request);
      history.shift();
      return page;
    });
  await log.load(true, true);
  expect(log.commits).toBe(before);
  expect(log.commits).toHaveLength(2400);
  expect(mocks.toast).toHaveBeenCalledOnce();
});

it("keeps identical multi-page rows and details without mutating a backend-owned page", async () => {
  const log = await topWindow(2400);
  const before = log.commits,
    details = log.details;
  mocks.backend.logCommitDetails.mockClear();
  mocks.backend.logQuery.mockImplementationOnce(async (request) => {
    const page = query(request);
    Object.freeze(page.commits);
    Object.freeze(page);
    return page;
  });
  await log.load(true, true);
  expect(log.commits).toBe(before);
  expect(log.details).toBe(details);
  expect(mocks.backend.logCommitDetails).not.toHaveBeenCalled();
  expect(mocks.backend.logQuery).toHaveBeenCalledTimes(3);
  expect(mocks.backend.logQuery.mock.calls.every(([request]) => request.limit <= 1000)).toBe(true);
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("accepts the verified tail as EOF when later history has disappeared", async () => {
  const log = await topWindow();
  await log.select("50");
  mocks.backend.logQuery.mockImplementationOnce(async (request) => {
    const page = query(request);
    history = history.slice(0, 1000);
    return page;
  });
  await log.load(true, true);
  expect(log.commits.map((c) => c.sha)).toEqual(initial.slice(0, 1000).map((c) => c.sha));
  expect(log.truncated).toBe(false);
  expect(log.selectedSha).toBe("50");
  expect(mocks.toast).not.toHaveBeenCalled();
});

it.each(["no-progress", "bad-offset"])("stops a malformed continuation: %s", async (kind) => {
  const log = await topWindow();
  const before = log.commits;
  mocks.backend.logQuery
    .mockImplementationOnce(async (request) => query(request))
    .mockImplementationOnce(async (request) =>
      kind === "no-progress"
        ? { commits: [initial[999]!], nextOffset: 1000, truncated: true }
        : { ...query(request), nextOffset: 1000 },
    );
  await log.load(true, true);
  expect(log.commits).toBe(before);
  expect(mocks.backend.logQuery).toHaveBeenCalledTimes(2);
  expect(mocks.toast).toHaveBeenCalledOnce();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("retains a new selection made while a later refresh page is pending", async () => {
  const log = await topWindow();
  const pending = deferred<LogPage>();
  mocks.backend.logQuery
    .mockImplementationOnce(async (request) => query(request))
    .mockReturnValueOnce(pending.promise);
  const refresh = log.load(true, true);
  await flushPromises();
  expect(log.loading).toBe(false);
  expect(useJobsStore().count).toBe(0);
  await log.select("1170");
  const details = log.details;
  pending.resolve(query(mocks.backend.logQuery.mock.lastCall![0]));
  await refresh;
  expect(log.selectedSha).toBe("1170");
  expect(log.details).toBe(details);
  expect(mocks.toast).not.toHaveBeenCalled();
});

it.each(["navigate", "same-path", "filter", "dispose"])(
  "does not publish or continue a late refresh after %s",
  async (change) => {
    const log = await topWindow(2400);
    const pending = deferred<LogPage>();
    mocks.backend.logQuery
      .mockImplementationOnce(async (request) => query(request))
      .mockReturnValueOnce(pending.promise);
    const refresh = log.load(true, true);
    await flushPromises();
    if (change === "navigate") workspace.repoPath = "B";
    else if (change === "same-path") workspace.generation++;
    else if (change === "filter") log.setTextFilter("other");
    else log.$dispose();
    const before = log.commits;
    pending.resolve(query(mocks.backend.logQuery.mock.lastCall![0]));
    await refresh;
    expect(log.commits).toBe(before);
    expect(mocks.backend.logQuery).toHaveBeenCalledTimes(2);
    expect(mocks.toast).not.toHaveBeenCalled();
  },
);

it("loads current history if the old first commit was already removed before locating", async () => {
  const log = await topWindow();
  history = initial.slice(1300);
  await log.load(true, true);
  await flushPromises();
  expect(log.commits.map((c) => c.sha)).toEqual(history.slice(0, 1200).map((c) => c.sha));
  expect(log.selectedSha).toBe("1300");
  expect(log.startOffset).toBe(0);
  expect(mocks.toast).not.toHaveBeenCalled();
});
