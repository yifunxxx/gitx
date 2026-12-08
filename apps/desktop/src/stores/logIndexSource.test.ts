import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia, type Pinia } from "pinia";
import { reactive } from "vue";
import { flushPromises } from "@vue/test-utils";
import { useLogStore } from "./logStore";
import { useJobsStore } from "./jobsStore";

const m = vi.hoisted(() => ({
  ws: {} as any,
  backend: { logIndexStatus: vi.fn(), logIndexRebuild: vi.fn(), logQuery: vi.fn() },
  toast: vi.fn(),
}));
vi.mock("@/lib/backend", async () => {
  const { withBackendActivity } =
    await vi.importActual<typeof import("@/lib/backend/activity")>("@/lib/backend/activity");
  const backend = withBackendActivity(m.backend);
  return { getBackend: () => backend };
});
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("@/composables/useToast", () => ({ toast: m.toast }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));

const status = (commitCount: number) => ({
  enabled: true,
  ready: commitCount > 0,
  progress: 1,
  commitCount,
  message: "",
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
let pinia: Pinia;
beforeEach(() => {
  vi.resetAllMocks();
  setActivePinia((pinia = createPinia()));
  m.ws = reactive({
    repoPath: "C:/project",
    repoId: "A",
    isRepo: true,
    generation: 1,
    navigationToken() {
      return this.generation;
    },
  });
  m.backend.logIndexStatus.mockResolvedValue(status(20));
  m.backend.logQuery.mockResolvedValue({ commits: [], nextOffset: 0, truncated: false });
  useJobsStore();
});
afterEach(() => disposePinia(pinia));

function invalidate(kind: string) {
  if (kind === "reopen") m.ws.generation++;
  if (kind === "repoId") m.ws.repoId = "replacement";
  if (kind === "not-repo") m.ws.isRepo = false;
  if (kind === "path") m.ws.repoPath = "C:/other";
  if (kind === "identity-roundtrip") {
    m.ws.repoId = "replacement";
    m.ws.repoId = "A";
  }
  if (kind === "repo-roundtrip") {
    m.ws.isRepo = false;
    m.ws.isRepo = true;
  }
}

it.each(["text", "authors", "revisions", "order", "regex", "foreground", "background"])(
  "publishes repository index status independently of a %s history change",
  async (kind) => {
    const pending = deferred<ReturnType<typeof status>>();
    m.backend.logIndexStatus.mockReturnValueOnce(pending.promise);
    const log = useLogStore();
    const read = log.refreshIndexStatus();
    let history: Promise<void> | undefined;
    const query = deferred<{ commits: []; nextOffset: number; truncated: boolean }>();
    if (kind === "text") log.setTextFilter("draft");
    if (kind === "authors") log.setAuthorFilter("QA");
    if (kind === "revisions") log.setRevisions(["main"]);
    if (kind === "order") log.setOrder("topo");
    if (kind === "regex") log.filters.regex = true;
    if (kind === "foreground" || kind === "background") {
      m.backend.logQuery.mockReturnValueOnce(query.promise);
      history = log.load(true, kind === "background");
    }
    pending.resolve(status(7));
    await read;
    const published = log.indexStatus;
    query.resolve({ commits: [], nextOffset: 0, truncated: false });
    await history;
    expect(published).toEqual(status(7));
    expect(m.toast).not.toHaveBeenCalled();
  },
);

it.each(["reopen", "repoId", "not-repo", "path", "identity-roundtrip", "repo-roundtrip"])(
  "clears a displayed index immediately on %s",
  (kind) => {
    const log = useLogStore();
    log.indexStatus = status(8);
    invalidate(kind);
    expect(log.indexStatus).toBeNull();
  },
);

it.each(
  ["reopen", "repoId", "not-repo", "path", "identity-roundtrip", "repo-roundtrip"].flatMap((kind) =>
    [false, true].map((failure) => ({ kind, failure })),
  ),
)("rejects obsolete rebuild publication on $kind, failure=$failure", async ({ kind, failure }) => {
  const pending = deferred<ReturnType<typeof status>>();
  const fresh = deferred<ReturnType<typeof status>>();
  m.backend.logIndexRebuild.mockReturnValueOnce(pending.promise);
  m.backend.logIndexStatus.mockReturnValueOnce(fresh.promise);
  const log = useLogStore();
  const request = log.rebuildIndex();
  invalidate(kind);
  expect(useJobsStore().count).toBe(1);
  // The actual same-path write remains deduplicated across source changes.
  if (kind !== "path") {
    await log.rebuildIndex();
    expect(m.backend.logIndexRebuild).toHaveBeenCalledTimes(1);
  }
  if (failure) pending.reject(new Error("obsolete rebuild"));
  else pending.resolve(status(99));
  await flushPromises();
  const early = {
    status: log.indexStatus,
    notices: m.toast.mock.calls.length,
    reads: m.backend.logIndexStatus.mock.calls.length,
    jobs: useJobsStore().count,
  };
  fresh.resolve(status(20));
  await request;
  const reread = kind !== "path" && kind !== "not-repo";
  expect(early).toEqual({ status: null, notices: 0, reads: reread ? 1 : 0, jobs: 0 });
  expect(log.indexStatus).toEqual(reread ? status(20) : null);
  expect(log.rebuildingIndex).toBe(false);
});

it.each([false, true])(
  "keeps a newer status when an old read settles, failure=%s",
  async (failure) => {
    const pending = deferred<ReturnType<typeof status>>();
    m.backend.logIndexStatus.mockReturnValueOnce(pending.promise);
    const log = useLogStore();
    const read = log.refreshIndexStatus();
    invalidate("repoId");
    await log.refreshIndexStatus();
    if (failure) pending.reject(new Error("old status"));
    else pending.resolve(status(99));
    await read;
    expect(log.indexStatus).toEqual(status(20));
  },
);

it("does not query an index after the current source ceases to be a repository", async () => {
  const log = useLogStore();
  invalidate("not-repo");
  await log.refreshIndexStatus();
  expect(m.backend.logIndexStatus).not.toHaveBeenCalled();
  expect(log.indexStatus).toBeNull();
});

it("lets a newer rebuild supersede the recovery status read", async () => {
  const first = deferred<ReturnType<typeof status>>();
  const recovery = deferred<ReturnType<typeof status>>();
  m.backend.logIndexRebuild.mockReturnValueOnce(first.promise).mockResolvedValueOnce(status(30));
  m.backend.logIndexStatus.mockReturnValueOnce(recovery.promise);
  const log = useLogStore();
  const request = log.rebuildIndex();
  invalidate("reopen");
  first.resolve(status(99));
  await flushPromises();
  expect(log.rebuildingIndex).toBe(false);
  await log.rebuildIndex();
  recovery.resolve(status(20));
  await request;
  expect(log.indexStatus).toEqual(status(30));
  expect(useJobsStore().count).toBe(0);
});
