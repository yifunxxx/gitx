import { beforeEach, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { computed, reactive } from "vue";
import { useSyncStore } from "./syncStore";

const m = vi.hoisted(() => ({
  ws: {} as any,
  trackedRemote: null as string | null,
  remotes: [] as { name: string; fetchUrl: string }[],
  update: vi.fn(),
  pull: vi.fn(),
  push: vi.fn(),
  begin: vi.fn(),
  refresh: vi.fn(),
  conflicts: vi.fn(),
  op: vi.fn(),
  stash: vi.fn(),
  toast: vi.fn(),
  dialog: vi.fn(),
  auth: vi.fn(),
  finished: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => ({ updateProjectRun: m.update, pullRun: m.pull, pushRun: m.push }) }));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("./branchesStore", () => ({
  useBranchesStore: () => ({
    refresh: m.refresh,
    remotes: m.remotes,
    refs: { local: [{ isHead: true, upstreamRemote: m.trackedRemote }] },
    hasFreshRefs: () => true,
  }),
}));
vi.mock("./changesStore", () => ({ useChangesStore: () => ({ refresh: m.refresh }) }));
vi.mock("./logStore", () => ({ useLogStore: () => ({ load: m.refresh }) }));
vi.mock("./conflictsStore", () => ({ useConflictsStore: () => ({ refresh: m.conflicts }) }));
vi.mock("./rewriteStore", () => ({ useRewriteStore: () => ({ refreshOpState: m.op }) }));
vi.mock("./stashShelfStore", () => ({ useStashShelfStore: () => ({ refresh: m.stash }) }));
vi.mock("./layoutStore", () => ({ useLayoutStore: () => ({}) }));
vi.mock("./jobsStore", () => ({
  useJobsStore: () => ({ started: vi.fn(), begin: m.begin, progress: vi.fn(), finished: m.finished }),
}));
vi.mock("@/composables/useDialog", () => ({ openDialog: m.dialog }));
vi.mock("@/features/merge/ConflictsDialog.vue", () => ({ default: {} }));
vi.mock("@/composables/useToast", () => ({ toast: m.toast, dismissToast: vi.fn() }));
vi.mock("@/composables/useCredentials", () => ({ handleAuthFailure: m.auth }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (s: string) => s } } }));

beforeEach(() => {
  vi.resetAllMocks();
  m.trackedRemote = null;
  m.remotes = [];
  setActivePinia(createPinia());
  m.ws = reactive({ repoPath: "/repo", navigation: 1, navigationToken() { return this.navigation; } });
  m.auth.mockResolvedValue(false);
});

it.each(["team/mirror", null])("uses only the update's tracked remote for authentication (%s)", async (tracked) => {
  m.trackedRemote = tracked;
  m.remotes = [
    { name: "aaa", fetchUrl: "https://unrelated.invalid/other.git" },
    { name: "team/mirror", fetchUrl: "https://upstream.invalid/main.git" },
  ];
  const error = new Error("Authentication failed");
  m.update.mockRejectedValue(error);
  await expect(useSyncStore().updateProject("merge")).rejects.toBe(error);
  const target = { url: tracked ? m.remotes[1]!.fetchUrl : null };
  expect(m.auth).toHaveBeenCalledWith(error, expect.objectContaining(target));
  m.trackedRemote = "aaa";
  m.toast.mock.calls.at(-1)![0].action.onClick();
  await vi.waitFor(() => expect(m.auth).toHaveBeenCalledTimes(2));
  expect(m.auth).toHaveBeenLastCalledWith(error, expect.objectContaining(target));
});

it("refreshes recovery state after an update conflict without retrying or offering credentials", async () => {
  const error = { code: "mergeConflict", message: "Saved local changes remain in Stash (abc123)" };
  m.update.mockRejectedValue(error);
  m.conflicts.mockRejectedValue(new Error("refresh failure"));
  const store = useSyncStore();
  await expect(store.updateProject("rebase")).rejects.toBe(error);
  expect(m.update).toHaveBeenCalledOnce();
  expect(m.refresh).toHaveBeenCalledTimes(3);
  expect(m.conflicts).toHaveBeenCalledOnce();
  expect(m.op).toHaveBeenCalledOnce();
  expect(m.stash).toHaveBeenCalledOnce();
  expect(m.toast).toHaveBeenCalledWith(
    expect.objectContaining({ description: error.message, action: undefined }),
  );
  expect(store.updating).toBe(false);
  expect(m.finished).toHaveBeenCalledOnce();
});

it("does not refresh another repository when an old update fails", async () => {
  let fail!: (reason: unknown) => void;
  m.update.mockReturnValue(
    new Promise((_, reject) => {
      fail = reject;
    }),
  );
  const store = useSyncStore();
  const request = store.updateProject("rebase");
  m.ws.repoPath = "/other";
  fail({ code: "rebaseConflict", message: "old update" });
  await expect(request).rejects.toMatchObject({ code: "rebaseConflict" });
  expect(m.refresh).not.toHaveBeenCalled();
  expect(m.stash).not.toHaveBeenCalled();
});

it.each(["save", "retry"])("reports the latest Pull failure during credential %s", async (stage) => {
  const first = { code: "authRequired", message: "Credentials required" };
  const failure = new Error(stage === "save" ? "Could not save session" : "Remote branch not found");
  m.pull.mockRejectedValueOnce(first).mockRejectedValueOnce(failure);
  if (stage === "save") m.auth.mockRejectedValueOnce(failure);
  else m.auth.mockResolvedValueOnce(true);
  const store = useSyncStore();
  await expect(store.pull({ remote: "origin", branch: "main" })).rejects.toBe(failure);
  expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({
    title: "syncUi.pulling origin/main", persistent: true, history: false,
  }));
  expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({
    description: failure.message, persistent: true,
  }));
  expect(m.pull).toHaveBeenCalledTimes(stage === "save" ? 1 : 2);
  expect(m.auth).toHaveBeenCalledOnce();
  expect(store.pulling).toBe(false);
  expect(m.finished).toHaveBeenCalledOnce();
});

it("discards late Pull retry feedback after workspace navigation", async () => {
  let rejectRetry!: (reason: Error) => void;
  m.pull.mockRejectedValueOnce({ code: "authRequired", message: "Credentials required" })
    .mockReturnValueOnce(new Promise((_, reject) => { rejectRetry = reject; }));
  m.auth.mockResolvedValueOnce(true);
  const store = useSyncStore();
  const pending = store.pull({ remote: "origin", branch: "main" });
  await vi.waitFor(() => expect(m.pull).toHaveBeenCalledTimes(2));
  m.ws.repoPath = "/other";
  rejectRetry(new Error("old failure"));
  await expect(pending).rejects.toThrow("old failure");
  expect(m.toast).not.toHaveBeenCalledWith(expect.objectContaining({ description: "old failure" }));
  expect(store.pulling).toBe(false);
});

it.each(["pull", "push", "update"] as const)("tracks the %s retry from a toast until it settles", async (kind) => {
  const store = useSyncStore();
  const backend = m[kind];
  const run = () => kind === "pull" ? store.pull({ remote: "origin", branch: "main" })
    : kind === "push" ? store.push({ remote: "origin", branch: "main", setUpstream: false, forceWithLease: false })
    : store.updateProject("merge");
  const busy = () => kind === "pull" ? store.pulling : kind === "push" ? store.pushing : store.updating;
  let confirm!: (value: boolean) => void;
  let finish!: () => void;
  const required = new Error("Authentication failed");
  backend.mockRejectedValueOnce(required).mockImplementationOnce(() =>
    new Promise(resolve => { finish = () => resolve({ message: "done", updated: false }); }));
  m.begin.mockReturnValueOnce("initial").mockReturnValueOnce("retry");
  await expect(run()).rejects.toBe(required);
  const action = m.toast.mock.calls.at(-1)![0].action;
  m.auth.mockReturnValueOnce(new Promise(resolve => { confirm = resolve; }));
  action.onClick();
  expect(busy()).toBe(true);
  expect(action.disabled()).toBe(true);
  action.onClick();
  await run();
  expect(m.auth).toHaveBeenCalledTimes(2);
  expect(backend).toHaveBeenCalledOnce();
  confirm(true);
  await vi.waitFor(() => expect(backend).toHaveBeenCalledTimes(2));
  expect(busy()).toBe(true);
  expect(m.finished.mock.calls).toEqual([["initial"]]);
  finish();
  await vi.waitFor(() => expect(busy()).toBe(false));
  expect(m.finished.mock.calls).toEqual([["initial"], ["retry"]]);
});

it.each(["switch", "reopen"])("updates the credential action's disabled binding on %s", async (mode) => {
  const store = useSyncStore();
  const error = new Error("Authentication failed");
  m.pull.mockRejectedValueOnce(error);
  await expect(store.pull({ remote: "origin", branch: "main" })).rejects.toBe(error);
  const action = m.toast.mock.calls.at(-1)![0].action;
  const disabled = computed(() => action.disabled());
  expect(disabled.value).toBe(false);
  if (mode === "switch") m.ws.repoPath = "/another";
  else m.ws.navigation++;
  expect(disabled.value).toBe(true);
  action.onClick();
  expect(m.auth).toHaveBeenCalledOnce();
});

it("finishes Git push before background refreshes and does not reload stash", async () => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  m.refresh.mockReturnValue(pending);
  const pushed = { message: "Pushed", rejected: false };
  m.push.mockResolvedValue(pushed);
  const store = useSyncStore();
  expect(await store.push({ remote: "origin", branch: "main", setUpstream: false, forceWithLease: false })).toEqual(pushed);
  expect(store.pushing).toBe(false);
  expect(m.refresh).toHaveBeenCalledTimes(3);
  expect(m.stash).not.toHaveBeenCalled();
  release();
});


it("offers the conflict resolver for an applied update with restore conflicts", async () => {
  const error = { code: "mergeConflict", args: { updateRestoreConflict: true, stash: "abc" } };
  m.update.mockRejectedValue(error);
  await expect(useSyncStore().updateProject("merge")).rejects.toBe(error);
  expect(m.auth).not.toHaveBeenCalled();
  expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "syncUi.updateRestoreConflicts" }));
  const action = m.toast.mock.calls.at(-1)![0].action;
  action.onClick();
  await vi.waitFor(() => expect(m.dialog).toHaveBeenCalledOnce());
  m.ws.navigation++;
  expect(await action.onClick()).toBe(false);
  expect(m.dialog).toHaveBeenCalledOnce();
});

it("explains an untracked overwrite without a generic Git error or a retry action", async () => {
  const error = { code: "untrackedWouldBeOverwritten", message: "raw Git output" };
  m.update.mockRejectedValue(error);
  await expect(useSyncStore().updateProject("merge")).rejects.toBe(error);
  expect(m.auth).not.toHaveBeenCalled();
  expect(m.toast).toHaveBeenCalledWith({
    title: "syncUi.untrackedUpdateBlocked",
    description: "syncUi.untrackedUpdateHelp",
    persistent: true,
  });
});

it("explains paused updates without leaving a permanent failure after completion", async () => {
  const error = { code: "mergeConflict", args: { updatePaused: true, stash: "abc" } };
  m.update.mockRejectedValue(error);
  await expect(useSyncStore().updateProject("merge")).rejects.toBe(error);
  expect(m.auth).not.toHaveBeenCalled();
  expect(m.toast).toHaveBeenCalledWith(expect.objectContaining({
    title: "syncUi.updatePaused", persistent: false, description: "syncUi.updatePausedHelp",
  }));
});
