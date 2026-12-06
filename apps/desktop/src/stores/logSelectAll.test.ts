import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia, type Pinia } from "pinia";
import { reactive } from "vue";
import { useLogStore } from "./logStore";
import { useJobsStore } from "./jobsStore";

const m = vi.hoisted(() => ({
  ws: {} as any,
  backend: {
    logCommitDetails: vi.fn(), logChangedFiles: vi.fn(), logQuery: vi.fn(),
    logLocate: vi.fn(), logIndexStatus: vi.fn(),
  },
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m.backend }));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn() }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));

function deferred() {
  let resolve!: (value: any) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<any>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const row = (sha: string) => ({
  sha, shortSha: sha, parents: [], refs: [], subject: sha, author: "QA",
  authorEmail: "qa@example.invalid", authorTime: 1, graph: { lane: 0, edges: [], color: 0 },
});
const page = (shas: string[]) => ({ commits: shas.map(row), nextOffset: shas.length, truncated: false });
let pinia: Pinia;
beforeEach(() => {
  vi.resetAllMocks();
  setActivePinia((pinia = createPinia()));
  m.ws = reactive({ repoPath: "A", repoId: "A", isRepo: true, generation: 1, navigationToken() { return this.generation; } });
  m.backend.logCommitDetails.mockImplementation(async ({ sha }) => row(sha));
  m.backend.logChangedFiles.mockResolvedValue([]);
  m.backend.logIndexStatus.mockResolvedValue(null);
  m.backend.logLocate.mockResolvedValue({ sha: "a", offset: null });
  useLogStore().commits = ["a", "b", "c", "d"].map(row);
});
afterEach(() => disposePinia(pinia));

it("selects only current, unique displayed commits and resets the range anchor to the focus", async () => {
  const log = useLogStore();
  await log.select("b");
  const details = log.details;
  const order = ["c", "missing", "a", "c", "b"];
  await log.selectAll(order);
  expect(log.selectedShas).toEqual(["c", "a", "b"]);
  expect(order).toEqual(["c", "missing", "a", "c", "b"]);
  expect(log.details).toBe(details);
  expect(m.backend.logCommitDetails).toHaveBeenCalledOnce();
  await log.select("d", false, true);
  expect(log.selectedShas).toEqual(["b", "c", "d"]);
});

it("falls back to the first displayed commit when focus is absent", async () => {
  const log = useLogStore();
  await log.selectAll(["d", "a"], "missing");
  expect(log.selectedSha).toBe("d");
  expect(log.details?.sha).toBe("d");
});

it.each([{ order: [] }, { order: ["missing"] }])("keeps empty or stale all-selection a no-op: $order", async ({ order }) => {
  const log = useLogStore();
  await log.select("b");
  const details = log.details;
  await log.selectAll(order);
  expect(log.selectedShas).toEqual(["b"]);
  expect(log.details).toBe(details);
  expect(m.backend.logCommitDetails).toHaveBeenCalledOnce();
});

it("shares pending focused details across repeated all-selection", async () => {
  const log = useLogStore();
  const pending = deferred();
  m.backend.logCommitDetails.mockReturnValue(pending.promise);
  const first = log.select("b");
  const all = log.selectAll();
  const repeat = log.selectAll();
  await vi.waitFor(() => expect(m.backend.logCommitDetails).toHaveBeenCalledOnce());
  expect(log.selectedShas).toEqual(["a", "b", "c", "d"]);
  expect(useJobsStore().count).toBe(1);
  pending.resolve(row("b"));
  await Promise.all([first, all, repeat]);
  expect(log.details?.sha).toBe("b");
  await vi.waitFor(() => expect(useJobsStore().count).toBe(0));
});

it("keeps all-selection after details fail and retries without collapsing it", async () => {
  const log = useLogStore();
  m.backend.logCommitDetails.mockRejectedValueOnce(new Error("read failed"));
  await expect(log.selectAll()).rejects.toThrow("read failed");
  expect(log.selectedShas).toEqual(["a", "b", "c", "d"]);
  expect(log.detailsError).toBe("read failed");
  await log.retryDetails();
  expect(log.selectedShas).toEqual(["a", "b", "c", "d"]);
  expect(log.details?.sha).toBe("a");
});

it.each([false, true])("preserves all-selection across a pending query (background=%s) without selecting new rows", async (background) => {
  const log = useLogStore();
  await log.select("b");
  const pending = deferred();
  m.backend.logQuery.mockReturnValue(pending.promise);
  const loading = background ? log.load(true, true) : log.applyFilters();
  await log.selectAll();
  pending.resolve(page(["b", "c", "new"]));
  await loading;
  expect(log.selectedShas).toEqual(["b", "c"]);
  expect(log.selectedSha).toBe("b");
  expect(log.details?.sha).toBe("b");
});

it.each(["locate", "window"])("supersedes an older navigation in its %s stage", async (stage) => {
  const log = useLogStore();
  await log.select("b");
  const pending = deferred();
  m.backend.logLocate.mockResolvedValue({ sha: "parent", offset: 100 });
  if (stage === "locate") m.backend.logLocate.mockReturnValue(pending.promise);
  else m.backend.logQuery.mockReturnValue(pending.promise);
  const navigation = log.goToHashOrRef("parent");
  if (stage === "window") await vi.waitFor(() => expect(m.backend.logQuery).toHaveBeenCalledOnce());
  await log.selectAll();
  pending.resolve(stage === "locate" ? { sha: "parent", offset: 100 } : page(["parent"]));
  expect(await navigation).toBeUndefined();
  expect(log.selectedShas).toEqual(["a", "b", "c", "d"]);
  expect(log.selectedSha).toBe("b");
  expect(log.commits.map((c) => c.sha)).toEqual(["a", "b", "c", "d"]);
});

it("ignores a late details response after repository navigation", async () => {
  const log = useLogStore();
  const pending = deferred();
  m.backend.logCommitDetails.mockReturnValue(pending.promise);
  const selecting = log.selectAll();
  m.ws.repoPath = "B";
  m.ws.generation++;
  pending.resolve(row("a"));
  await selecting;
  expect(log.selectedShas).toEqual([]);
  expect(log.details).toBeNull();
});

it("does not mutate a disposed store", async () => {
  const log = useLogStore();
  await log.select("b");
  log.$dispose();
  await log.selectAll();
  expect(log.selectedShas).toEqual(["b"]);
  expect(m.backend.logCommitDetails).toHaveBeenCalledOnce();
});
