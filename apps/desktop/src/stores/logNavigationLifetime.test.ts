import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia, type Pinia } from "pinia";
import { reactive } from "vue";
import { flushPromises } from "@vue/test-utils";
import { useLogStore } from "./logStore";
import { useJobsStore } from "./jobsStore";

const m = vi.hoisted(() => ({
  ws: {} as any,
  backend: {
    logLocate: vi.fn(),
    logQuery: vi.fn(),
    logCommitDetails: vi.fn(),
    logChangedFiles: vi.fn(),
    logIndexStatus: vi.fn(),
  },
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m.backend }));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn() }));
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
const page = (sha: string) => ({ commits: [row(sha)], nextOffset: 151, truncated: false });
function deferred() {
  let resolve!: (value: any) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<any>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
let pinia: Pinia;
beforeEach(async () => {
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
  m.backend.logLocate.mockResolvedValue({ sha: "parent", offset: 100 });
  m.backend.logQuery.mockResolvedValue(page("parent"));
  m.backend.logCommitDetails.mockImplementation(async ({ sha }) => row(sha));
  m.backend.logChangedFiles.mockResolvedValue([]);
  m.backend.logIndexStatus.mockResolvedValue(null);
  useLogStore().commits = [row("tip"), row("other")];
  await useLogStore().select("tip");
});
afterEach(() => disposePinia(pinia));

it.each(
  ["locate", "window"].flatMap((stage) =>
    [
      "selection",
      "same",
      "all",
      "retry",
      "filters",
      "navigation",
      "path",
      "repoId",
      "not-repo",
      "dispose",
    ].map((kind) => ({ stage, kind })),
  ),
)(
  "releases caller waits on $kind during $stage while tracking the real read",
  async ({ kind, stage }) => {
    const pending = deferred();
    if (stage === "locate") m.backend.logLocate.mockReturnValue(pending.promise);
    else m.backend.logQuery.mockReturnValue(pending.promise);
    const log = useLogStore();
    let finished = 0;
    const first = log.goToHashOrRef("parent").then(() => finished++);
    await flushPromises();
    const repeated = log.goToHashOrRef("parent").then(() => finished++);
    if (kind === "selection") await log.select("other");
    if (kind === "same") await log.select("tip");
    if (kind === "all") await log.selectAll();
    if (kind === "retry") await log.retryDetails();
    if (kind === "filters") log.setTextFilter("new");
    if (kind === "navigation") m.ws.generation++;
    if (kind === "path") m.ws.repoPath = "B";
    if (kind === "repoId") m.ws.repoId = "reopened";
    if (kind === "not-repo") m.ws.isRepo = false;
    if (kind === "dispose") log.$dispose();
    await flushPromises();
    const beforeResponse = { finished, locating: log.locating, jobs: useJobsStore().count };
    pending.resolve(stage === "locate" ? { sha: "parent", offset: 100 } : page("parent"));
    await Promise.all([first, repeated]);
    await flushPromises();
    expect(beforeResponse).toEqual({ finished: 2, locating: false, jobs: 1 });
    expect(m.backend.logQuery).toHaveBeenCalledTimes(stage === "locate" ? 0 : 1);
    expect(log.selectedSha).not.toBe("parent");
    expect(useJobsStore().count).toBe(0);
  },
);

it.each(["locate", "window"])(
  "releases callers before an obsolete %s failure arrives",
  async (stage) => {
    const pending = deferred(),
      log = useLogStore();
    if (stage === "locate") m.backend.logLocate.mockReturnValue(pending.promise);
    else m.backend.logQuery.mockReturnValue(pending.promise);
    let finished = false;
    const first = log.goToHashOrRef("parent").then(() => (finished = true));
    await flushPromises();
    await log.select("other");
    await flushPromises();
    const released = finished;
    pending.reject(new Error("late failure"));
    await first;
    await flushPromises();
    expect(released).toBe(true);
    expect(log.selectedSha).toBe("other");
    expect(log.error).toBeNull();
    expect(useJobsStore().count).toBe(0);
  },
);

it("ends superseded callers without clearing the newer navigation or actual tasks", async () => {
  const old = deferred(),
    current = deferred(),
    log = useLogStore();
  m.backend.logLocate.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  let oldDone = false;
  const first = log.goToHashOrRef("old").then(() => (oldDone = true));
  const second = log.goToHashOrRef("parent");
  await flushPromises();
  expect(oldDone).toBe(true);
  expect(log.locating).toBe(true);
  expect(useJobsStore().count).toBe(2);
  old.reject(new Error("obsolete"));
  await first;
  await flushPromises();
  expect(log.locating).toBe(true);
  expect(useJobsStore().count).toBe(1);
  current.resolve({ sha: "parent", offset: 100 });
  expect(await second).toBe("parent");
  await flushPromises();
  expect(log.selectedSha).toBe("parent");
  expect(useJobsStore().count).toBe(0);
});

it.each(["equivalent-filters", "skipped-background"])(
  "preserves valid navigation during %s",
  async (kind) => {
    const pending = deferred(),
      log = useLogStore();
    m.backend.logLocate.mockReturnValue(pending.promise);
    let finished = false;
    const first = log.goToHashOrRef("parent").then((value) => {
      finished = true;
      return value;
    });
    if (kind === "equivalent-filters") log.setTextFilter("");
    else await log.load(true, true);
    await flushPromises();
    expect(finished).toBe(false);
    expect(log.locating).toBe(true);
    pending.resolve({ sha: "parent", offset: 100 });
    expect(await first).toBe("parent");
    expect(log.selectedSha).toBe("parent");
  },
);

it("foreground refresh releases navigation while preserving its real read task", async () => {
  const pending = deferred(),
    log = useLogStore();
  m.backend.logLocate.mockReturnValue(pending.promise);
  let finished = false;
  const first = log.goToHashOrRef("parent").then(() => (finished = true));
  m.backend.logQuery.mockResolvedValue(page("refreshed"));
  await log.load(true);
  await flushPromises();
  expect(finished).toBe(true);
  expect(log.locating).toBe(false);
  expect(useJobsStore().count).toBe(1);
  pending.resolve({ sha: "parent", offset: 100 });
  await first;
  await flushPromises();
  expect(log.selectedSha).toBe("refreshed");
  expect(useJobsStore().count).toBe(0);
});
