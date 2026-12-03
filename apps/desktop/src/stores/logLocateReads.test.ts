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
const page = (sha: string) => ({
  commits: [row(sha)],
  nextOffset: 151,
  truncated: true,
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
  m.backend.logQuery.mockImplementation(async () => page("parent"));
  m.backend.logLocate.mockResolvedValue({ sha: "parent", offset: 100 });
  m.backend.logCommitDetails.mockImplementation(async ({ sha }) => row(sha));
  m.backend.logChangedFiles.mockResolvedValue([]);
  m.backend.logIndexStatus.mockResolvedValue(null);
  useLogStore().commits = [row("tip"), row("other")];
});
afterEach(() => disposePinia(pinia));

it.each(["locate", "window"])(
  "repeated navigation shares the %s read and only its owner reveals",
  async (stage) => {
    const pending = deferred();
    if (stage === "locate")
      m.backend.logLocate.mockReturnValue(pending.promise);
    else m.backend.logQuery.mockReturnValue(pending.promise);
    const log = useLogStore();
    const first = log.goToHashOrRef("parent");
    if (stage === "window")
      await vi.waitFor(() => expect(m.backend.logQuery).toHaveBeenCalledOnce());
    const repeated = [log.goToHashOrRef("parent"), log.goToHashOrRef("parent")];
    const reads = m.backend.logLocate.mock.calls.length;
    const tasks = useJobsStore().count;
    pending.resolve(
      stage === "locate" ? { sha: "parent", offset: 100 } : page("parent"),
    );
    const results = await Promise.all([first, ...repeated]);
    expect(reads).toBe(1);
    expect(tasks).toBe(1);
    expect(results).toEqual(["parent", undefined, undefined]);
    expect(m.backend.logQuery).toHaveBeenCalledOnce();
    expect(m.backend.logCommitDetails).toHaveBeenCalledExactlyOnceWith({
      path: "A",
      sha: "parent",
    });
    expect(log.selectedSha).toBe("parent");
    expect(log.locating).toBe(false);
    await vi.waitFor(() => expect(useJobsStore().count).toBe(0));
  },
);

it.each(["locate", "window"])(
  "reports a shared %s failure once and allows a new attempt",
  async (stage) => {
    const pending = deferred();
    if (stage === "locate")
      m.backend.logLocate.mockReturnValue(pending.promise);
    else m.backend.logQuery.mockReturnValue(pending.promise);
    const log = useLogStore();
    const first = log.goToHashOrRef("parent");
    const firstResult = first.catch((error) => error.message);
    if (stage === "window")
      await vi.waitFor(() => expect(m.backend.logQuery).toHaveBeenCalledOnce());
    const repeated = log
      .goToHashOrRef("parent")
      .catch((error) => error.message);
    const reads = m.backend.logLocate.mock.calls.length;
    pending.reject(new Error("Cannot locate parent"));
    expect(await firstResult).toBe("Cannot locate parent");
    expect(await repeated).toBeUndefined();
    expect(reads).toBe(1);
    expect(log.locating).toBe(false);
    m.backend.logLocate.mockResolvedValue({ sha: "parent", offset: 100 });
    m.backend.logQuery.mockResolvedValue(page("parent"));
    expect(await log.goToHashOrRef("parent")).toBe("parent");
    expect(m.backend.logLocate).toHaveBeenCalledTimes(2);
  },
);

it("replaces a different target and preserves its pending state when the old request finishes", async () => {
  const old = deferred(),
    current = deferred();
  m.backend.logLocate
    .mockReturnValueOnce(old.promise)
    .mockReturnValue(current.promise);
  const log = useLogStore();
  const first = log.goToHashOrRef("old");
  const second = log.goToHashOrRef("parent");
  old.resolve({ sha: "old", offset: 10 });
  expect(await first).toBeUndefined();
  expect(log.locating).toBe(true);
  const third = log.goToHashOrRef("parent");
  const reads = m.backend.logLocate.mock.calls.length;
  current.resolve({ sha: "parent", offset: 100 });
  expect(await second).toBe("parent");
  expect(await third).toBeUndefined();
  expect(reads).toBe(2);
  expect(log.selectedSha).toBe("parent");
});

it.each(["single", "same", "empty", "range"])(
  "a %s selection invalidates an earlier same-target navigation",
  async (kind) => {
    const old = deferred(),
      current = deferred();
    const log = useLogStore();
    await log.select("tip");
    m.backend.logLocate
      .mockReturnValueOnce(old.promise)
      .mockReturnValue(current.promise);
    const first = log.goToHashOrRef("parent");
    if (kind === "single") await log.select("other");
    if (kind === "same") await log.select("tip");
    if (kind === "empty") await log.select("tip", true);
    if (kind === "range") await log.select("other", false, true);
    const chosen = [...log.selectedShas];
    const second = log.goToHashOrRef("parent");
    old.resolve({ sha: "parent", offset: 100 });
    expect(await first).toBeUndefined();
    expect(log.selectedShas).toEqual(chosen);
    current.resolve({ sha: "parent", offset: 100 });
    expect(await second).toBe("parent");
    expect(m.backend.logLocate).toHaveBeenCalledTimes(2);
  },
);

it("reuses equivalent filters but replaces an away-and-back filter generation", async () => {
  const old = deferred(),
    current = deferred();
  let response = old.promise;
  m.backend.logLocate.mockImplementation(() => response);
  const log = useLogStore();
  log.setTextFilter("matching");
  const first = log.goToHashOrRef("parent");
  log.setTextFilter("matching");
  const same = log.goToHashOrRef("parent");
  const sameReads = m.backend.logLocate.mock.calls.length;
  response = current.promise;
  log.setTextFilter("other");
  log.setTextFilter("matching");
  const changed = log.goToHashOrRef("parent");
  old.resolve({ sha: "parent", offset: 100 });
  await Promise.all([first, same]);
  expect(log.selectedSha).toBeNull();
  current.resolve({ sha: "parent", offset: 100 });
  expect(await changed).toBe("parent");
  expect(sameReads).toBe(1);
  expect(m.backend.logLocate).toHaveBeenCalledTimes(2);
});

it.each(["path", "reopen", "repoId"])(
  "replaces same-target requests after repository %s changes",
  async (kind) => {
    const old = deferred(),
      current = deferred();
    m.backend.logLocate
      .mockReturnValueOnce(old.promise)
      .mockReturnValue(current.promise);
    const log = useLogStore();
    const first = log.goToHashOrRef("parent");
    if (kind === "path") m.ws.repoPath = "B";
    else if (kind === "reopen") m.ws.generation++;
    else m.ws.repoId = "new-id";
    const second = log.goToHashOrRef("parent");
    old.resolve({ sha: "parent", offset: 100 });
    expect(await first).toBeUndefined();
    expect(log.locating).toBe(true);
    current.resolve({ sha: "parent", offset: 100 });
    expect(await second).toBe("parent");
    expect(m.backend.logLocate).toHaveBeenCalledTimes(2);
  },
);

it("does not reuse completed navigation and lets refresh supersede a pending one", async () => {
  const log = useLogStore();
  expect(await log.goToHashOrRef("parent")).toBe("parent");
  expect(await log.goToHashOrRef("parent")).toBe("parent");
  expect(m.backend.logLocate).toHaveBeenCalledTimes(2);
  const pending = deferred();
  m.backend.logLocate.mockReturnValueOnce(pending.promise);
  const previous = log.goToHashOrRef("old");
  await log.load(true);
  pending.resolve({ sha: "old", offset: 300 });
  expect(await previous).toBeUndefined();
  expect(log.selectedSha).toBe("parent");
});

it("releases the busy task after disposal without publishing a late result", async () => {
  const pending = deferred();
  m.backend.logLocate.mockReturnValue(pending.promise);
  const log = useLogStore();
  const first = log.goToHashOrRef("parent");
  const second = log.goToHashOrRef("parent");
  log.$dispose();
  pending.resolve({ sha: "parent", offset: 100 });
  expect(await Promise.all([first, second])).toEqual([undefined, undefined]);
  expect(m.backend.logQuery).not.toHaveBeenCalled();
  expect(log.selectedSha).toBeNull();
  expect(useJobsStore().count).toBe(0);
});

it("shares a hidden-parent miss and starts a fresh lookup after explicit filter clearing", async () => {
  const pending = deferred();
  m.backend.logLocate.mockReturnValue(pending.promise);
  const log = useLogStore();
  log.setTextFilter("matching");
  const first = log.goToHashOrRef("parent");
  const second = log.goToHashOrRef("parent");
  pending.resolve({ sha: "parent", offset: null });
  expect(await Promise.all([first, second])).toEqual([undefined, undefined]);
  expect(m.backend.logLocate).toHaveBeenCalledOnce();
  expect(log.navigationMiss).toBe("parent");
  expect(m.backend.logQuery).not.toHaveBeenCalled();
  m.backend.logLocate.mockResolvedValue({ sha: "parent", offset: 100 });
  expect(await log.revealNavigationTarget()).toBe("parent");
  expect(log.filters.text).toBeNull();
  expect(log.navigationMiss).toBeNull();
});

it("finishes parent navigation while the target detail read is still pending", async () => {
  const pending = deferred();
  m.backend.logCommitDetails.mockReturnValue(pending.promise);
  const log = useLogStore();
  const first = log.goToHashOrRef("parent");
  const second = log.goToHashOrRef("parent");
  expect(await Promise.all([first, second])).toEqual(["parent", undefined]);
  expect(log.locating).toBe(false);
  expect(log.detailsLoading).toBe(true);
  expect(m.backend.logLocate).toHaveBeenCalledOnce();
  pending.resolve(row("parent"));
  await vi.waitFor(() => expect(log.detailsLoading).toBe(false));
  expect(useJobsStore().count).toBe(0);
});
