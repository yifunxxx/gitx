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
  useLogStore().commits = ["a", "b", "c", "d"].map(row);
});
afterEach(() => disposePinia(pinia));

const page = (shas = ["a", "b", "c", "d"]) => ({
  commits: shas.map(row),
  nextOffset: shas.length,
  truncated: false,
});

it.each(["single", "ctrl", "shift", "deselect"])(
  "preserves the user's %s gesture while a foreground query is pending",
  async (gesture) => {
    const log = useLogStore();
    await log.select("a");
    const query = deferred();
    m.backend.logQuery.mockReturnValueOnce(query.promise);
    const loading = log.applyFilters();
    if (gesture === "single") await log.select("c");
    else if (gesture === "ctrl") await log.select("c", true);
    else if (gesture === "shift") await log.select("c", false, true);
    else await log.select("a", true);
    const focus = log.selectedSha;
    const selected = [...log.selectedShas];
    const details = log.details;
    const files = log.changedFiles;
    const reads = m.backend.logCommitDetails.mock.calls.length;
    query.resolve(page());
    const mayScroll = await loading;
    expect(log.selectedSha).toBe(focus);
    expect(log.selectedShas).toEqual(selected);
    expect(log.details).toBe(details);
    if (gesture === "deselect") expect(log.changedFiles).toEqual([]);
    else expect(log.changedFiles).toBe(files);
    expect(m.backend.logCommitDetails).toHaveBeenCalledTimes(reads);
    expect(mayScroll()).toBe(false);
    if (gesture === "shift") {
      await log.select("b", false, true);
      expect(log.selectedShas).toEqual(["a", "b"]);
    }
    expect(log.loading).toBe(false);
    await vi.waitFor(() => expect(useJobsStore().count).toBe(0));
  },
);

it.each([false, true])("keeps a new selection if the filter changes=%s", async (changed) => {
  const log = useLogStore();
  await log.select("a");
  if (changed) log.setTextFilter("matching");
  const query = deferred();
  m.backend.logQuery.mockReturnValueOnce(query.promise);
  const loading = log.applyFilters();
  await log.select("c");
  query.resolve(page(["b", "c", "d"]));
  const mayScroll = await loading;
  expect(log.selectedSha).toBe("c");
  expect(log.selectedShas).toEqual(["c"]);
  expect(mayScroll()).toBe(false);
});

it("retains the surviving selection when the focused row and anchor disappear", async () => {
  const log = useLogStore();
  await log.select("a");
  const query = deferred();
  m.backend.logQuery.mockReturnValueOnce(query.promise);
  const loading = log.applyFilters();
  await log.select("b");
  await log.select("c", true);
  query.resolve(page(["a", "b", "d"]));
  await loading;
  await vi.waitFor(() => expect(log.details?.sha).toBe("b"));
  expect(log.selectedShas).toEqual(["b"]);
  await log.select("d", false, true);
  expect(log.selectedShas).toEqual(["b", "d"]);
});

it("uses a visible fallback if all new selections disappear", async () => {
  const log = useLogStore();
  await log.select("a");
  const query = deferred();
  m.backend.logQuery.mockReturnValueOnce(query.promise);
  const loading = log.applyFilters();
  await log.select("c");
  query.resolve(page(["d", "a"]));
  await loading;
  expect(log.selectedSha).toBe("d");
  expect(log.selectedShas).toEqual(["d"]);
});

it("does not repeat pending details for a selection made during the query", async () => {
  const log = useLogStore();
  await log.select("a");
  const query = deferred();
  const detail = deferred();
  m.backend.logQuery.mockReturnValueOnce(query.promise);
  const loading = log.applyFilters();
  m.backend.logCommitDetails.mockReturnValueOnce(detail.promise);
  const selecting = log.select("c");
  await Promise.resolve();
  query.resolve(page());
  await loading;
  expect(log.selectedSha).toBe("c");
  expect(log.detailsLoading).toBe(true);
  expect(m.backend.logCommitDetails).toHaveBeenCalledTimes(2);
  detail.resolve(row("c"));
  await selecting;
  expect(log.details?.sha).toBe("c");
  await vi.waitFor(() => expect(useJobsStore().count).toBe(0));
});

it("refreshes changed metadata without collapsing a new range", async () => {
  const log = useLogStore();
  await log.select("a");
  const query = deferred();
  m.backend.logQuery.mockReturnValueOnce(query.promise);
  const loading = log.applyFilters();
  await log.select("c", false, true);
  const changed = { ...row("c"), author: "Updated" };
  m.backend.logCommitDetails.mockResolvedValueOnce(changed);
  const result = page();
  result.commits[2] = changed;
  query.resolve(result);
  await loading;
  await vi.waitFor(() => expect(log.details?.author).toBe("Updated"));
  expect(log.selectedSha).toBe("c");
  expect(log.selectedShas).toEqual(["a", "b", "c"]);
  await log.select("b", false, true);
  expect(log.selectedShas).toEqual(["a", "b"]);
});

it("keeps a new details error actionable instead of selecting an earlier commit", async () => {
  const log = useLogStore();
  await log.select("a");
  const query = deferred();
  m.backend.logQuery.mockReturnValueOnce(query.promise);
  const loading = log.applyFilters();
  m.backend.logChangedFiles.mockRejectedValueOnce(new Error("retry details"));
  await expect(log.select("c")).rejects.toThrow("retry details");
  query.resolve(page());
  await loading;
  expect(log.selectedSha).toBe("c");
  expect(log.detailsError).toBe("retry details");
  await log.retryDetails();
  expect(log.details?.sha).toBe("c");
});

it.each([false, true])("retains ordinary reload behavior (background=%s)", async (background) => {
  const log = useLogStore();
  await log.select("b");
  const details = log.details;
  m.backend.logQuery.mockResolvedValue(page());
  await log.load(true, background);
  await vi.waitFor(() => expect(log.details?.sha).toBe("b"));
  expect(log.selectedShas).toEqual(["b"]);
  expect(m.backend.logCommitDetails).toHaveBeenCalledTimes(background ? 1 : 2);
  if (background) expect(log.details).toBe(details);
});

it.each(["single", "deselect"])("keeps %s input when the pending query fails", async (gesture) => {
  const log = useLogStore();
  await log.select("a");
  const query = deferred();
  m.backend.logQuery.mockReturnValueOnce(query.promise);
  const loading = log.applyFilters();
  if (gesture === "single") await log.select("c");
  else await log.select("a", true);
  const selected = [...log.selectedShas];
  const reads = m.backend.logCommitDetails.mock.calls.length;
  query.reject(new Error("history unavailable"));
  const mayScroll = await loading;
  expect(log.error).toBe("history unavailable");
  expect(log.selectedShas).toEqual(selected);
  expect(m.backend.logCommitDetails).toHaveBeenCalledTimes(reads);
  expect(mayScroll()).toBe(false);
});

it("clears removed selections and details when the new result is empty", async () => {
  const log = useLogStore();
  await log.select("a");
  const query = deferred();
  m.backend.logQuery.mockReturnValueOnce(query.promise);
  const loading = log.applyFilters();
  await log.select("c", false, true);
  query.resolve(page([]));
  await loading;
  expect(log.selectedSha).toBeNull();
  expect(log.selectedShas).toEqual([]);
  expect(log.details).toBeNull();
  expect(log.changedFiles).toEqual([]);
});

it("discards pending details for changed metadata while retaining the new selection", async () => {
  const log = useLogStore();
  await log.select("a");
  const query = deferred();
  const details = deferred();
  m.backend.logQuery.mockReturnValueOnce(query.promise);
  const loading = log.applyFilters();
  m.backend.logCommitDetails.mockReturnValueOnce(details.promise);
  const selected = log.select("c");
  await Promise.resolve();
  const changed = { ...row("c"), author: "Updated" };
  const result = page();
  result.commits[2] = changed;
  m.backend.logCommitDetails.mockResolvedValueOnce(changed);
  query.resolve(result);
  await loading;
  await vi.waitFor(() => expect(log.details?.author).toBe("Updated"));
  details.resolve(row("c"));
  await selected;
  expect(log.selectedSha).toBe("c");
  expect(log.details?.author).toBe("Updated");
  await vi.waitFor(() => expect(useJobsStore().count).toBe(0));
});

it("keeps the surviving focus and resets a removed range anchor", async () => {
  const log = useLogStore();
  await log.select("a");
  const query = deferred();
  m.backend.logQuery.mockReturnValueOnce(query.promise);
  const loading = log.applyFilters();
  await log.select("c", false, true);
  query.resolve(page(["b", "c", "d"]));
  await loading;
  expect(log.selectedShas).toEqual(["b", "c"]);
  await log.select("d", false, true);
  expect(log.selectedShas).toEqual(["c", "d"]);
});

it("shares a pending query without letting either Apply reset a later choice", async () => {
  const log = useLogStore();
  await log.select("a");
  const query = deferred();
  m.backend.logQuery.mockReturnValueOnce(query.promise);
  const first = log.applyFilters();
  const second = log.applyFilters();
  await log.select("c");
  query.resolve(page());
  const checks = await Promise.all([first, second]);
  expect(checks.map((current) => current())).toEqual([false, false]);
  expect(log.selectedSha).toBe("c");
  expect(m.backend.logQuery).toHaveBeenCalledOnce();
});

it.each(["repository", "reopen", "dispose", "supersede"])(
  "does not publish the pending selection after %s invalidates the query",
  async (kind) => {
    const log = useLogStore();
    await log.select("a");
    const query = deferred();
    m.backend.logQuery.mockReturnValueOnce(query.promise).mockResolvedValue(page(["new"]));
    const loading = log.applyFilters();
    await log.select("c");
    if (kind === "repository") m.ws.repoPath = "B";
    else if (kind === "reopen") m.ws.generation++;
    else if (kind === "dispose") log.$dispose();
    if (kind !== "dispose") await log.load();
    const selection = [...log.selectedShas];
    query.resolve(page());
    const mayScroll = await loading;
    expect(log.selectedShas).toEqual(selection);
    expect(mayScroll()).toBe(false);
    await vi.waitFor(() => expect(useJobsStore().count).toBe(0));
  },
);
