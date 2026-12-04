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
  toast: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m.backend }));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("@/composables/useToast", () => ({ toast: m.toast }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));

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
const page = (shas = ["top", "a", "b", "c", "d"]) => ({
  commits: shas.map(row),
  nextOffset: shas.length,
  truncated: false,
});
function deferred() {
  let resolve!: (value: any) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<any>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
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
  m.backend.logQuery.mockResolvedValue(page());
  m.backend.logLocate.mockResolvedValue({ sha: "top", offset: null });
  m.backend.logCommitDetails.mockImplementation(async ({ sha }) => row(sha));
  m.backend.logChangedFiles.mockResolvedValue([{ path: "file.txt", status: "M" }]);
  m.backend.logIndexStatus.mockResolvedValue(null);
  useLogStore().commits = page().commits;
});
afterEach(() => disposePinia(pinia));

it.each(["range", "ctrl"])(
  "keeps surviving %s selections when refresh removes the focus",
  async (kind) => {
    const log = useLogStore();
    await log.select("a");
    if (kind === "ctrl") await log.select("b", true);
    await log.select("c", kind === "ctrl", kind === "range");
    m.backend.logQuery.mockResolvedValue(page(["top", "a", "b", "d"]));
    await log.load(true, true);
    expect(log.selectedShas).toEqual(["a", "b"]);
    expect(log.selectedSha).toBe("b");
    await vi.waitFor(() => expect(log.details?.sha).toBe("b"));
    await log.select("d", false, true);
    expect(log.selectedShas).toEqual(kind === "range" ? ["a", "b", "d"] : ["b", "d"]);
    await vi.waitFor(() => expect(useJobsStore().count).toBe(0));
  },
);

it("repairs a removed range anchor without rereading the surviving focus", async () => {
  const log = useLogStore();
  await log.select("a");
  await log.select("c", false, true);
  const details = log.details;
  const reads = m.backend.logCommitDetails.mock.calls.length;
  m.backend.logQuery.mockResolvedValue(page(["top", "b", "c", "d"]));
  await log.load(true, true);
  expect(log.selectedShas).toEqual(["b", "c"]);
  expect(log.details).toBe(details);
  expect(m.backend.logCommitDetails).toHaveBeenCalledTimes(reads);
  await log.select("d", false, true);
  expect(log.selectedShas).toEqual(["c", "d"]);
});

it.each([false, true])(
  "keeps deliberate deselection through a background refresh (empty interlude=%s)",
  async (empty) => {
    const log = useLogStore();
    await log.select("b");
    await log.select("b", true);
    if (empty) {
      m.backend.logQuery.mockResolvedValue(page([]));
      await log.load(true, true);
    }
    m.backend.logQuery.mockResolvedValue(page());
    const reads = m.backend.logCommitDetails.mock.calls.length;
    await log.load(true, true);
    expect(log.selectedSha).toBeNull();
    expect(log.selectedShas).toEqual([]);
    expect(log.details).toBeNull();
    expect(log.changedFiles).toEqual([]);
    expect(m.backend.logCommitDetails).toHaveBeenCalledTimes(reads);
  },
);

it("keeps a deliberate empty selection when background refresh fails", async () => {
  const log = useLogStore();
  await log.select("b");
  await log.select("b", true);
  m.backend.logQuery.mockRejectedValue(new Error("refresh failed"));
  await log.load(true, true);
  expect(log.selectedSha).toBeNull();
  expect(log.selectedShas).toEqual([]);
  expect(log.error).toBeNull();
  expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({ description: "refresh failed" }));
});

it("still selects an initial result when first loading in the background", async () => {
  const log = useLogStore();
  log.commits = [];
  await log.load(true, true);
  expect(log.selectedSha).toBe("top");
  await vi.waitFor(() => expect(log.details?.sha).toBe("top"));
});

it("uses the first actual result if every selected commit disappears", async () => {
  const log = useLogStore();
  await log.select("a");
  await log.select("c", false, true);
  m.backend.logQuery.mockResolvedValue(page(["top", "d"]));
  await log.load(true, true);
  expect(log.selectedShas).toEqual(["top"]);
  await vi.waitFor(() => expect(log.details?.sha).toBe("top"));
});

it("keeps the window, focus, range and details on refresh failure", async () => {
  const log = useLogStore();
  await log.select("a");
  await log.select("c", false, true);
  const before = { commits: log.commits, details: log.details, selected: log.selectedShas };
  m.backend.logQuery.mockRejectedValue(new Error("offline"));
  await log.load(true, true);
  expect(log.commits).toBe(before.commits);
  expect(log.details).toBe(before.details);
  expect(log.selectedShas).toBe(before.selected);
  await log.select("d", false, true);
  expect(log.selectedShas).toEqual(["a", "b", "c", "d"]);
});

it("ignores late removed-focus details after selecting a surviving commit", async () => {
  const log = useLogStore();
  await log.select("a");
  const oldDetails = deferred();
  m.backend.logCommitDetails.mockReturnValueOnce(oldDetails.promise);
  const selecting = log.select("c", false, true);
  await Promise.resolve();
  m.backend.logQuery.mockResolvedValue(page(["top", "a", "b", "d"]));
  await log.load(true, true);
  await vi.waitFor(() => expect(log.details?.sha).toBe("b"));
  oldDetails.resolve(row("c"));
  await selecting;
  expect(log.details?.sha).toBe("b");
  expect(log.selectedShas).toEqual(["a", "b"]);
  await vi.waitFor(() => expect(useJobsStore().count).toBe(0));
});

it.each(["foreground", "repository", "reopen"])(
  "does not carry deselection into a new %s load",
  async (kind) => {
    const log = useLogStore();
    await log.select("b");
    await log.select("b", true);
    if (kind === "repository") m.ws.repoPath = "B";
    if (kind === "reopen") {
      m.ws.generation++;
      log.commits = [];
    }
    await log.load(true, kind !== "foreground");
    expect(log.selectedSha).toBe("top");
    expect(log.selectedShas).toEqual(["top"]);
  },
);

it("keeps the selection array and details for an unchanged background snapshot", async () => {
  const log = useLogStore();
  await log.select("a");
  await log.select("c", false, true);
  const selection = log.selectedShas;
  const details = log.details;
  await log.load(true, true);
  expect(log.selectedShas).toBe(selection);
  expect(log.details).toBe(details);
});

it("keeps the surviving range actionable when its replacement details fail", async () => {
  const log = useLogStore();
  await log.select("a");
  await log.select("c", false, true);
  m.backend.logChangedFiles.mockRejectedValueOnce(new Error("details unavailable"));
  m.backend.logQuery.mockResolvedValue(page(["top", "a", "b", "d"]));
  await log.load(true, true);
  await vi.waitFor(() => expect(log.detailsError).toBe("details unavailable"));
  expect(log.selectedShas).toEqual(["a", "b"]);
  await log.retryDetails();
  expect(log.details?.sha).toBe("b");
  expect(log.selectedShas).toEqual(["a", "b"]);
});

it("clears the empty choice after the user selects again", async () => {
  const log = useLogStore();
  await log.select("a");
  await log.select("a", true);
  await log.select("c");
  m.backend.logQuery.mockResolvedValue(page(["top", "d"]));
  await log.load(true, true);
  expect(log.selectedSha).toBe("top");
});

it("selects new history after an empty result that was not a user deselection", async () => {
  const log = useLogStore();
  await log.select("a");
  m.backend.logQuery.mockResolvedValue(page([]));
  await log.load(true, true);
  expect(log.selectedSha).toBeNull();
  m.backend.logQuery.mockResolvedValue(page());
  await log.load(true, true);
  expect(log.selectedSha).toBe("top");
});
