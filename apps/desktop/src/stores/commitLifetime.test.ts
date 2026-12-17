import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { reactive } from "vue";
import { flushPromises } from "@vue/test-utils";
import { useCommitStore } from "./commitStore";
import { i18n } from "@/i18n";

const mocks = vi.hoisted(() => ({
  workspace: {} as any,
  changes: {} as any,
  backend: { commitCreate: vi.fn(), commitHeadMessage: vi.fn(), commitKeepPreparedAmend: vi.fn() },
  rewrite: { busy: false, refreshOpState: vi.fn() },
  branches: { refresh: vi.fn() },
  log: { load: vi.fn() },
  toast: vi.fn(),
  dismissToast: vi.fn(),
}));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks.backend }));
vi.mock("./changesStore", () => ({ useChangesStore: () => mocks.changes }));
vi.mock("./rewriteStore", () => ({ useRewriteStore: () => mocks.rewrite }));
vi.mock("./branchesStore", () => ({ useBranchesStore: () => mocks.branches }));
vi.mock("./logStore", () => ({ useLogStore: () => mocks.log }));
vi.mock("@/composables/useToast", () => ({ toast: mocks.toast, dismissToast: mocks.dismissToast }));
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const committed = { sha: "123456789", subject: "saved", amended: false };
const key = (path: string) => `gitx.commitDraft.${path}`;
let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  pinia = createPinia();
  setActivePinia(pinia);
  mocks.workspace = reactive({
    repoPath: "A",
    repoId: "id-A",
    isRepo: true,
    navigation: 1,
    navigationToken() {
      return this.navigation;
    },
  });
  mocks.changes = reactive({
    stagingMode: false,
    checkedPaths: ["first.txt"],
    repositoryContentRevision: 0,
    checkedCommitSelection() {
      return this.checkedPaths.map((path: string) => ({ path, listIds: ["default"] }));
    },
    setChecked: vi.fn(),
    refresh: vi.fn(),
  });
  mocks.rewrite.busy = false;
});
afterEach(() => {
  disposePinia(pinia);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("explains index locks and preserves the panel draft and selection", async () => {
  const store = useCommitStore();
  store.message = "retry after lock";
  const error = { code: "indexLocked", message: "File exists (os error 80)" };
  mocks.backend.commitCreate.mockRejectedValueOnce(error);
  await expect(store.commit()).rejects.toEqual(error);
  expect(mocks.toast).toHaveBeenCalledWith({
    title: "Commit failed",
    description: i18n.global.t("commit.indexLocked"),
  });
  expect(store.message).toBe("retry after lock");
  expect(mocks.changes.setChecked).not.toHaveBeenCalled();
  expect(store.committing).toBe(false);
});

const invalidations = [
  ["navigation starts", () => ++mocks.workspace.navigation],
  [
    "A to B to A",
    () => {
      mocks.workspace.repoPath = "B";
      mocks.workspace.repoPath = "A";
    },
  ],
  [
    "same-path repository identity",
    () => {
      mocks.workspace.repoId = "replacement-A";
    },
  ],
  [
    "repository becomes unavailable",
    () => {
      mocks.workspace.isRepo = false;
    },
  ],
  ["store disposal", () => useCommitStore().$dispose()],
] as const;

it("saves drafts to their owner even when typing and navigation share a tick", async () => {
  localStorage.setItem(key("B"), "draft B");
  const store = useCommitStore();
  store.message = "new draft A";
  mocks.workspace.repoPath = "B";
  await flushPromises();
  expect(store.message).toBe("draft B");
  expect(localStorage.getItem(key("A"))).toBe("new draft A");
  expect(localStorage.getItem(key("B"))).toBe("draft B");
});

it.each(invalidations)(
  "does not clear, notify, or refresh a newer session after %s",
  async (_label, invalidate) => {
    const store = useCommitStore();
    store.message = "submitted A";
    const pending = deferred<typeof committed>();
    mocks.backend.commitCreate.mockReturnValue(pending.promise);
    const operation = store.commit();
    invalidate();
    store.message = "current draft";
    await flushPromises();
    mocks.toast.mockClear();
    pending.resolve(committed);
    expect(await operation).toEqual(committed);
    expect(store.message).toBe("current draft");
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(mocks.changes.setChecked).not.toHaveBeenCalled();
    expect(mocks.changes.refresh).not.toHaveBeenCalled();
    expect(mocks.rewrite.refreshOpState).not.toHaveBeenCalled();
    expect(mocks.log.load).not.toHaveBeenCalled();
  },
);

it.each(invalidations)(
  "does not report an old commit failure in the new session after %s",
  async (_label, invalidate) => {
    const store = useCommitStore();
    store.message = "submitted A";
    const pending = deferred<typeof committed>();
    mocks.backend.commitCreate.mockReturnValue(pending.promise);
    const operation = store.commit();
    invalidate();
    store.message = "current draft";
    pending.reject(new Error("old hook failure"));
    await expect(operation).rejects.toThrow("old hook failure");
    expect(store.message).toBe("current draft");
    expect(mocks.toast).not.toHaveBeenCalled();
  },
);

it("blocks repeated submission, including returning to the same repository while it runs", async () => {
  const store = useCommitStore();
  store.message = "submitted A";
  const pending = deferred<typeof committed>();
  mocks.backend.commitCreate.mockReturnValue(pending.promise);
  const operation = store.commit();
  await store.commit();
  mocks.workspace.repoPath = "B";
  mocks.workspace.repoPath = "A";
  store.message = "another A";
  await store.commit();
  expect(mocks.backend.commitCreate).toHaveBeenCalledOnce();
  pending.resolve(committed);
  await operation;
  expect(store.committing).toBe(false);
});

it("finishing a previous repository does not unlock the current repository's commit", async () => {
  const store = useCommitStore();
  store.message = "submitted A";
  const a = deferred<typeof committed>();
  const b = deferred<typeof committed>();
  mocks.backend.commitCreate.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
  const operationA = store.commit();
  mocks.workspace.repoPath = "B";
  mocks.workspace.repoId = "id-B";
  store.message = "submitted B";
  const operationB = store.commit();
  expect(mocks.backend.commitCreate).toHaveBeenCalledTimes(2);
  a.resolve(committed);
  await operationA;
  expect(store.committing).toBe(true);
  expect(store.message).toBe("submitted B");
  b.resolve(committed);
  await operationB;
  expect(store.committing).toBe(false);
});

it.each([false, true])(
  "retains edits made during submission, even if text returns to its original value: %s",
  async (sameText) => {
    const store = useCommitStore();
    store.message = "submitted";
    const pending = deferred<typeof committed>();
    mocks.backend.commitCreate.mockReturnValue(pending.promise);
    const operation = store.commit();
    store.message = "new draft";
    if (sameText) store.message = "submitted";
    pending.resolve(committed);
    await operation;
    expect(store.message).toBe(sameText ? "submitted" : "new draft");
    expect(localStorage.getItem(key("A"))).toBe(store.message);
    expect(mocks.backend.commitCreate.mock.calls[0][0].message).toBe("submitted");
    expect(store.messageHistory).toEqual(["submitted"]);
  },
);

it("does not clear a newer file selection after a successful commit", async () => {
  const store = useCommitStore();
  store.message = "submitted";
  const pending = deferred<typeof committed>();
  mocks.backend.commitCreate.mockReturnValue(pending.promise);
  const operation = store.commit();
  mocks.changes.checkedPaths = ["next.txt"];
  pending.resolve(committed);
  await operation;
  expect(mocks.changes.setChecked).not.toHaveBeenCalled();
  expect(mocks.backend.commitCreate.mock.calls[0][0].changelistFiles).toEqual([
    { path: "first.txt", listIds: ["default"] },
  ]);
});

it("marks Amend selected during loading but prevents a commit before the head message is ready", async () => {
  const store = useCommitStore();
  store.message = "ordinary draft";
  const pending = deferred<string>();
  mocks.backend.commitHeadMessage.mockReturnValue(pending.promise);
  const operation = store.setAmend(true);
  expect(store.amend).toBe(true);
  await store.commit();
  expect(mocks.backend.commitCreate).not.toHaveBeenCalled();
  pending.resolve("HEAD subject\n\nHEAD body\n");
  await operation;
  expect(store.message).toBe("HEAD subject\n\nHEAD body\n");
  expect(localStorage.getItem(key("A"))).toBe("ordinary draft");
  await store.setAmend(false);
  expect(store.message).toBe("ordinary draft");
});

it("cancels a pending Amend load immediately when it is unchecked", async () => {
  const store = useCommitStore();
  store.message = "ordinary draft";
  const pending = deferred<string>();
  mocks.backend.commitHeadMessage.mockReturnValue(pending.promise);
  const operation = store.setAmend(true);
  await store.setAmend(false);
  pending.resolve("old HEAD message");
  await operation;
  expect(store.amend).toBe(false);
  expect(store.message).toBe("ordinary draft");
});

it("keeps manual edits typed while Amend is loading", async () => {
  const store = useCommitStore();
  store.message = "ordinary draft";
  const pending = deferred<string>();
  mocks.backend.commitHeadMessage.mockReturnValue(pending.promise);
  const operation = store.setAmend(true);
  store.message = "manual amend text";
  pending.resolve("HEAD message");
  await operation;
  expect(store.message).toBe("manual amend text");
});

it.each(invalidations)("ignores an old Amend message after %s", async (_label, invalidate) => {
  const store = useCommitStore();
  store.message = "ordinary draft";
  const pending = deferred<string>();
  mocks.backend.commitHeadMessage.mockReturnValue(pending.promise);
  const operation = store.setAmend(true);
  invalidate();
  store.message = "current draft";
  pending.resolve("old HEAD message");
  await operation;
  expect(store.message).toBe("current draft");
});

it("blocks Amend after a load failure and supports retry without losing the ordinary draft", async () => {
  const store = useCommitStore();
  store.message = "ordinary draft";
  mocks.backend.commitHeadMessage
    .mockRejectedValueOnce(new Error("HEAD is unavailable"))
    .mockResolvedValueOnce("HEAD message");
  await store.setAmend(true);
  await store.commit();
  expect(mocks.backend.commitCreate).not.toHaveBeenCalled();
  await store.setAmend(true);
  expect(mocks.backend.commitHeadMessage).toHaveBeenCalledTimes(2);
  expect(store.message).toBe("HEAD message");
  await store.setAmend(false);
  expect(store.message).toBe("ordinary draft");
});

it("does not change Amend mode while a commit is running", async () => {
  const store = useCommitStore();
  store.message = "submitted";
  const pending = deferred<typeof committed>();
  mocks.backend.commitCreate.mockReturnValue(pending.promise);
  const operation = store.commit();
  await store.setAmend(true);
  expect(mocks.backend.commitHeadMessage).not.toHaveBeenCalled();
  expect(store.amend).toBe(false);
  pending.resolve(committed);
  await operation;
});

it("restores the unused ordinary draft after a successful Amend", async () => {
  const store = useCommitStore();
  store.message = "ordinary draft";
  mocks.backend.commitHeadMessage.mockResolvedValue("HEAD message");
  await store.setAmend(true);
  mocks.backend.commitCreate.mockResolvedValue({ ...committed, amended: true });
  await store.commit();
  expect(store.amend).toBe(false);
  expect(store.message).toBe("ordinary draft");
  expect(localStorage.getItem(key("A"))).toBe("ordinary draft");
});

it("keeps session drafts and warns once when persistent storage is unavailable", () => {
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("full");
    },
  });

  const store = useCommitStore();
  store.message = "draft A";
  store.message = "new draft A";
  expect(mocks.toast).toHaveBeenCalledOnce();
  mocks.workspace.repoPath = "B";
  store.message = "draft B";
  mocks.workspace.repoPath = "A";
  expect(store.message).toBe("new draft A");
  expect(mocks.toast).toHaveBeenCalledTimes(2);
});

it("does not misreport success when removing the saved draft fails", async () => {
  const store = useCommitStore();
  store.message = "submitted";
  vi.stubGlobal("localStorage", {
    getItem: localStorage.getItem.bind(localStorage),
    setItem: localStorage.setItem.bind(localStorage),
    removeItem: () => {
      throw new Error("blocked");
    },
  });
  mocks.backend.commitCreate.mockResolvedValue(committed);
  expect(await store.commit()).toEqual(committed);
  expect(store.message).toBe("");
  expect(mocks.toast.mock.calls.map(([value]) => value.title)).not.toContain("Commit failed");
  mocks.workspace.repoPath = "B";
  mocks.workspace.repoPath = "A";
  expect(store.message).toBe("");
});

it("blocks commit and Amend changes while a history rewrite is active", async () => {
  const store = useCommitStore();
  store.message = "draft";
  mocks.rewrite.busy = true;
  await store.commit();
  await store.setAmend(true);
  expect(mocks.backend.commitCreate).not.toHaveBeenCalled();
  expect(mocks.backend.commitHeadMessage).not.toHaveBeenCalled();
});

it("handles synchronous refresh failures without reporting a committed change as failed", async () => {
  const store = useCommitStore();
  store.message = "draft";
  mocks.backend.commitCreate.mockResolvedValue(committed);
  mocks.changes.refresh.mockImplementation(() => {
    throw new Error("refresh error");
  });
  expect(await store.commit()).toEqual(committed);
  expect(mocks.toast).toHaveBeenCalledOnce();
  expect(mocks.toast.mock.calls[0][0].title).toBe("Changes committed");
});

it("dialog commits use their own message and files while preserving panel drafts and selection", async () => {
  const store = useCommitStore();
  store.message = "panel draft";
  store.amend = true;
  mocks.backend.commitCreate.mockResolvedValue(committed);
  expect(
    await store.commitFiles(["selected.txt", "selected.txt"], "dialog subject\n\nbody", false),
  ).toEqual(committed);
  expect(mocks.backend.commitCreate).toHaveBeenCalledExactlyOnceWith({
    repoId: "id-A",
    path: "A",
    message: "dialog subject\n\nbody",
    amend: false,
    noVerify: true,
    paths: ["selected.txt"],
  });
  expect(store.message).toBe("panel draft");
  expect(localStorage.getItem(key("A"))).toBe("panel draft");
  expect(store.amend).toBe(true);
  expect(mocks.changes.setChecked).not.toHaveBeenCalled();
  expect(mocks.changes.refresh).toHaveBeenCalledOnce();
});

it("shares the submission lock between dialog and panel and releases it after a rejected hook", async () => {
  const store = useCommitStore();
  store.message = "panel draft";
  const pending = deferred<typeof committed>();
  mocks.backend.commitCreate.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(committed);
  const operation = store.commitFiles(["selected.txt"], "dialog message");
  await store.commitFiles(["another.txt"], "duplicate");
  await store.commit();
  expect(mocks.backend.commitCreate).toHaveBeenCalledOnce();
  pending.reject(new Error("hook rejected"));
  await expect(operation).rejects.toThrow("hook rejected");
  expect(store.committing).toBe(false);
  expect(mocks.changes.refresh).not.toHaveBeenCalled();
  expect(store.message).toBe("panel draft");
  expect(await store.commitFiles(["selected.txt"], "retry")).toEqual(committed);
});

it("does not refresh or notify an old dialog commit after repository navigation", async () => {
  const store = useCommitStore();
  const pending = deferred<typeof committed>();
  mocks.backend.commitCreate.mockReturnValue(pending.promise);
  const operation = store.commitFiles(["selected.txt"], "old dialog");
  mocks.workspace.navigation++;
  store.message = "new draft";
  pending.resolve(committed);
  expect(await operation).toEqual(committed);
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(mocks.changes.refresh).not.toHaveBeenCalled();
  expect(store.message).toBe("new draft");
});

it("keeps dialog commit success even when subsequent refresh fails", async () => {
  const store = useCommitStore();
  mocks.backend.commitCreate.mockResolvedValue(committed);
  mocks.changes.refresh.mockRejectedValue(new Error("refresh failed"));
  expect(await store.commitFiles(["selected.txt"], "dialog")).toEqual(committed);
  expect(mocks.toast).toHaveBeenCalledOnce();
  expect(store.committing).toBe(false);
});

it("releases the commit after status refresh even if history and refs are still loading", async () => {
  const store = useCommitStore();
  const history = deferred<void>();
  const refs = deferred<void>();
  mocks.log.load.mockReturnValue(history.promise);
  mocks.branches.refresh.mockReturnValue(refs.promise);
  mocks.backend.commitCreate.mockResolvedValue(committed);
  store.message = "ready";
  let result: unknown;
  const commit = store.commit().then(value => { result = value; });
  await flushPromises();
  expect(result).toEqual(committed);
  expect(store.committing).toBe(false);
  expect(mocks.log.load).toHaveBeenCalledOnce();
  expect(mocks.branches.refresh).toHaveBeenCalledOnce();
  refs.resolve();
  history.resolve();
  await commit;
});

it("runs checks against the current changelist without changing the draft or recording a commit", async () => {
  const store = useCommitStore();
  store.message = "draft to keep";
  mocks.backend.commitCreate.mockResolvedValue({ sha: "", subject: "", amended: false });
  await store.runChecks();
  expect(mocks.backend.commitCreate).toHaveBeenCalledWith(expect.objectContaining({
    message: "draft to keep",
    options: { checksOnly: true },
  }));
  expect(store.message).toBe("draft to keep");
  expect(store.committing).toBe(false);
});

it("passes commit options only to the active repository", async () => {
  const store = useCommitStore();
  store.message = "identity test";
  store.author = "Another Person <author@example.invalid>";
  store.authorDate = "2005-04-03T02:01";
  store.signOff = true;
  store.checkWhitespace = true;
  store.runHooks = false;
  mocks.backend.commitCreate.mockResolvedValue(committed);
  await store.commit();
  expect(mocks.backend.commitCreate).toHaveBeenCalledWith(expect.objectContaining({
    noVerify: true,
    options: {
      author: "Another Person <author@example.invalid>",
      authorDate: new Date("2005-04-03T02:01").toISOString(),
      signOff: true,
      checkWhitespace: true,
    },
  }));
  expect(store.author).toBe("");
  expect(store.authorDate).toBe("");
});

const earlier = {
  target: { oid: "a".repeat(40), expectedHead: { oid: "b".repeat(40), symbolicRef: "refs/heads/main" }, useStaged: false },
  subject: "Earlier subject",
  message: "Earlier subject\n\nEarlier body",
};

it("loads an earlier subject and only writes the exact selection on explicit submission", async () => {
  const store = useCommitStore();
  store.message = "ordinary draft";
  store.selectEarlierAmend(earlier);
  expect(store.message).toBe(earlier.message);
  expect(store.amend).toBe(true);
  expect(mocks.backend.commitCreate).not.toHaveBeenCalled();
  mocks.backend.commitCreate.mockResolvedValue({ ...committed, amended: true });
  await store.commit();
  expect(mocks.backend.commitCreate).toHaveBeenCalledExactlyOnceWith({
    repoId: "id-A", path: "A", message: earlier.message, amend: true, noVerify: false,
    changelistFiles: [{ path: "first.txt", listIds: ["default"] }],
    options: { amendTarget: earlier.target },
  });
  expect(store.earlierAmend).toBeNull();
  expect(store.message).toBe("ordinary draft");
});

it("keeps the earlier target, selection and draft after a conflict", async () => {
  const store = useCommitStore();
  store.selectEarlierAmend(earlier);
  store.message = "my amendment";
  mocks.backend.commitCreate.mockRejectedValue(new Error("conflict"));
  await expect(store.commit()).rejects.toThrow("conflict");
  expect(store.earlierAmend).toEqual(earlier);
  expect(store.message).toBe("my amendment");
  expect(mocks.changes.setChecked).not.toHaveBeenCalled();
});

const recoveryFailure = { code: "invalidArgument", args: { preparedAmendToken: "prepared" } };
async function offerRecovery() {
  const store = useCommitStore();
  store.message = "ordinary draft";
  store.selectEarlierAmend({ target: { oid: "old", expectedHead: { oid: "head", symbolicRef: "refs/heads/main" }, useStaged: false }, subject: "old", message: "prepared message" });
  mocks.backend.commitCreate.mockRejectedValueOnce(recoveryFailure);
  mocks.toast.mockReturnValueOnce("recovery-notice");
  await expect(store.commit()).rejects.toBe(recoveryFailure);
  expect(mocks.backend.commitKeepPreparedAmend).not.toHaveBeenCalled();
  return { store, action: mocks.toast.mock.lastCall?.[0]?.action };
}

it("keeps only on explicit action and preserves newer edits and selection", async () => {
  const { store, action } = await offerRecovery();
  store.message = "new draft";
  store.author = "New Author <new@example.invalid>";
  mocks.changes.checkedPaths = ["new.txt"];
  mocks.backend.commitKeepPreparedAmend.mockResolvedValueOnce(committed);
  expect(action.disabled()).toBe(false);
  action.onClick();
  expect(action.onClick()).toBe(false);
  expect(mocks.backend.commitKeepPreparedAmend).toHaveBeenCalledExactlyOnceWith("A", "prepared");
  await flushPromises();
  expect(store.message).toBe("new draft");
  expect(store.author).toBe("New Author <new@example.invalid>");
  expect(store.amend).toBe(false);
  expect(mocks.changes.setChecked).not.toHaveBeenCalled();
  expect(mocks.changes.refresh).toHaveBeenCalledWith(true);
});

it.each([
  () => { ++mocks.workspace.navigation; },
  () => { mocks.workspace.branch = { head: "other", detached: false }; },
])("expires a recovery action when its workspace or branch changes", async (invalidate) => {
  const { action } = await offerRecovery();
  invalidate();
  expect(action.disabled()).toBe(true);
  expect(action.onClick()).toBe(false);
  expect(mocks.dismissToast).toHaveBeenCalledWith("recovery-notice");
  expect(mocks.backend.commitKeepPreparedAmend).not.toHaveBeenCalled();
});


it("does not expire Amend recovery on a status refresh of the same branch", async () => {
  mocks.workspace.branch = { head: "main", detached: false };
  const { action } = await offerRecovery();
  mocks.workspace.branch = { head: "main", detached: false };
  expect(action.disabled()).toBe(false);
  expect(mocks.dismissToast).not.toHaveBeenCalled();
});

it("keeps a failed check visible, then replaces it with an explicit retry result", async () => {
  const store = useCommitStore();
  store.message = "keep this draft";
  const waiting = deferred<typeof committed>();
  mocks.backend.commitCreate.mockReturnValueOnce(waiting.promise);
  const running = store.runChecks();
  expect(store.checking).toBe(true);
  waiting.reject({ code: "gitCommandFailed", message: "first.txt:1: trailing whitespace" });
  await expect(running).rejects.toBeDefined();
  expect(store.checking).toBe(false);
  expect(store.checkResult).toEqual({ status: "failed", detail: "first.txt:1: trailing whitespace" });
  expect(store.message).toBe("keep this draft");
  mocks.backend.commitCreate.mockResolvedValueOnce({ sha: "", subject: "", amended: false });
  await store.runChecks();
  expect(store.checkResult).toEqual({ status: "passed" });
  expect(mocks.changes.setChecked).not.toHaveBeenCalled();
});

it.each([
  ["selection", () => mocks.changes.checkedPaths.push("second.txt")],
  ["same status but different contents", () => mocks.changes.repositoryContentRevision++],
  ["repository switch", () => mocks.workspace.navigation++],
] as const)("discards a check that finished after %s changed", async (_label, invalidate) => {
  const store = useCommitStore();
  const waiting = deferred<typeof committed>();
  mocks.backend.commitCreate.mockReturnValueOnce(waiting.promise);
  const running = store.runChecks();
  invalidate();
  waiting.resolve(committed);
  await running;
  expect(store.checking).toBe(false);
  expect(store.checkResult).toBeNull();
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("marks a whitespace error stale after content changes", async () => {
  const store = useCommitStore();
  store.message = "blocked draft";
  store.checkWhitespace = true;
  const error = { code: "gitCommandFailed", message: "first.txt:3: trailing whitespace", args: { commitCheck: "whitespace" } };
  mocks.backend.commitCreate.mockRejectedValueOnce(error);
  await expect(store.commit()).rejects.toEqual(error);
  expect(store.checkResult).toEqual({ status: "failed", detail: error.message });
  expect(store.message).toBe("blocked draft");
  mocks.changes.repositoryContentRevision++;
  expect(store.checkResult).toMatchObject({ status: "failed", stale: true });
});
