import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { reactive } from "vue";
import { flushPromises } from "@vue/test-utils";
import type { DiffFileResult } from "@/lib/backend";
import { useDiffStore } from "./diffStore";

const m = vi.hoisted(() => ({
  ws: {} as any,
  layout: {} as any,
  diffFile: vi.fn(),
  diffFileAt: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m }));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("./layoutStore", () => ({ useLayoutStore: () => m.layout }));

function deferred() {
  let resolve!: (value: DiffFileResult) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<DiffFileResult>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function result(text = "after"): DiffFileResult {
  return {
    path: "file.txt",
    leftLabel: "before",
    rightLabel: "after",
    leftText: "before",
    rightText: text,
    binary: false,
    tooLarge: false,
    encoding: "utf-8",
    hunks: [],
  };
}
const sha = "a".repeat(40),
  other = "b".repeat(40);
type Kind = "file" | "renamed" | "fixed" | "mutable";
const kinds: Kind[] = ["file", "renamed", "fixed", "mutable"];
function open(store: ReturnType<typeof useDiffStore>, kind: Kind) {
  if (kind === "file") return store.openFileDiff("file.txt");
  if (kind === "renamed")
    return store.openFileDiff("file.txt", "head", "index", {
      leftPath: "old.txt",
    });
  return store.openRevDiff(
    "file.txt",
    sha,
    kind === "fixed" ? other : "WORKTREE",
    "old.txt",
  );
}
const backend = (kind: Kind) => (kind === "file" ? m.diffFile : m.diffFileAt);
let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  vi.resetAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
  m.ws = reactive({
    repoId: "A",
    repoPath: "A",
    generation: 0,
    navigationToken() {
      return this.generation;
    },
  });
  m.layout = reactive({
    activeEditorKind: "diff",
    bottomOpen: true,
    bottomMaximized: false,
  });
  m.diffFile.mockResolvedValue(result());
  m.diffFileAt.mockResolvedValue(result());
});
afterEach(() => disposePinia(pinia));

it.each(kinds)(
  "shares a pending %s open and waits for its result",
  async (kind) => {
    const response = deferred(),
      store = useDiffStore();
    backend(kind).mockReturnValue(response.promise);
    const first = open(store, kind);
    const id = store.activeId;
    m.layout.activeEditorKind = "file";
    let finished = false;
    const repeated = open(store, kind).then(() => {
      finished = true;
    });
    const third = open(store, kind);
    await flushPromises();
    expect(finished).toBe(false);
    expect(store.activeId).toBe(id);
    expect(m.layout.activeEditorKind).toBe("diff");
    expect(store.tabs).toHaveLength(1);
    expect(store.tabs[0]?.loading).toBe(true);
    expect(backend(kind)).toHaveBeenCalledTimes(1);
    response.resolve(result("shared"));
    await Promise.all([first, repeated, third]);
    expect(finished).toBe(true);
    expect(store.tabs[0]?.result?.rightText).toBe("shared");
    expect(store.tabs[0]?.loading).toBe(false);
  },
);

it.each(kinds)(
  "joins the current %s refresh while keeping the previous paint",
  async (kind) => {
    const store = useDiffStore();
    await open(store, kind);
    const previous = store.tabs[0]!.result;
    const response = deferred();
    backend(kind).mockReturnValue(response.promise);
    const refreshing = store.reloadTab(store.activeId!);
    let completed = false;
    const reopening = open(store, kind).then(() => {
      completed = true;
    });
    await flushPromises();
    expect(completed).toBe(false);
    expect(backend(kind)).toHaveBeenCalledTimes(2);
    expect(store.tabs[0]?.result).toBe(previous);
    response.resolve(result("refreshed"));
    await Promise.all([refreshing, reopening]);
    expect(store.tabs[0]?.result?.rightText).toBe("refreshed");
  },
);

it.each(kinds)(
  "clears a failed %s opening so the next input can retry",
  async (kind) => {
    const response = deferred(),
      store = useDiffStore();
    backend(kind).mockReturnValueOnce(response.promise);
    const initial = open(store, kind),
      repeated = open(store, kind);
    response.reject(new Error("read failed"));
    await Promise.all([initial, repeated]);
    expect(store.tabs[0]?.error).toBe("read failed");
    expect(store.tabs[0]?.loading).toBe(false);
    await open(store, kind);
    expect(backend(kind)).toHaveBeenCalledTimes(2);
    expect(store.tabs[0]?.error).toBeNull();
    expect(store.tabs[0]?.result?.rightText).toBe("after");
  },
);

it.each(["force", "reload", "whitespace"])(
  "lets %s supersede an older read and keeps the newer pending read",
  async (action) => {
    const store = useDiffStore(),
      old = deferred(),
      latest = deferred();
    m.diffFile.mockReturnValueOnce(old.promise).mockReturnValue(latest.promise);
    const initial = store.openFileDiff("file.txt");
    const id = store.activeId!;
    const replacement =
      action === "force"
        ? store.openFileDiff("file.txt", "index", "worktree", { force: true })
        : action === "reload"
          ? store.reloadTab(id)
          : store.setIgnoreWhitespace(id, "all");
    expect(m.diffFile).toHaveBeenCalledTimes(2);
    old.resolve(result("obsolete"));
    await initial;
    expect(store.tabs[0]?.loading).toBe(true);
    expect(store.tabs[0]?.result).toBeNull();
    const repeated = store.openFileDiff("file.txt");
    expect(m.diffFile).toHaveBeenCalledTimes(2);
    latest.resolve(result("latest"));
    await Promise.all([replacement, repeated]);
    expect(store.tabs[0]?.result?.rightText).toBe("latest");
    if (action === "whitespace")
      expect(m.diffFile).toHaveBeenLastCalledWith(
        expect.objectContaining({ ignoreWhitespace: "all" }),
      );
  },
);

it.each(["close", "navigation", "repoId", "path"])(
  "does not join an obsolete read after %s",
  async (change) => {
    const store = useDiffStore(),
      old = deferred(),
      current = deferred();
    m.diffFile
      .mockReturnValueOnce(old.promise)
      .mockReturnValue(current.promise);
    const initial = store.openFileDiff("file.txt");
    if (change === "close") store.closeTab(store.activeId!);
    else if (change === "navigation") ++m.ws.generation;
    else if (change === "repoId") m.ws.repoId = "new-A";
    else m.ws.repoPath = "B";
    const reopened = store.openFileDiff("file.txt");
    old.resolve(result("obsolete"));
    await initial;
    const repeated = store.openFileDiff("file.txt");
    expect(m.diffFile).toHaveBeenCalledTimes(2);
    current.resolve(result("new lifecycle"));
    await Promise.all([reopened, repeated]);
    expect(store.tabs).toHaveLength(1);
    expect(store.tabs[0]?.result?.rightText).toBe("new lifecycle");
  },
);

it.each([false, true])(
  "preserves newer repository changes during a pending read (hidden=%s)",
  async (hidden) => {
    const store = useDiffStore(),
      old = deferred(),
      current = deferred();
    m.diffFile
      .mockReturnValueOnce(old.promise)
      .mockReturnValue(current.promise);
    const initial = store.openFileDiff("file.txt");
    if (hidden) m.layout.activeEditorKind = "file";
    const refresh = store.refreshLiveTabs();
    expect(m.diffFile).toHaveBeenCalledTimes(hidden ? 1 : 2);
    const reopened = store.openFileDiff("file.txt");
    expect(m.diffFile).toHaveBeenCalledTimes(2);
    old.resolve(result("obsolete"));
    await initial;
    expect(store.tabs[0]?.result).toBeNull();
    current.resolve(result("new event"));
    await Promise.all([refresh, reopened]);
    expect(store.tabs[0]?.result?.rightText).toBe("new event");
  },
);

it("keeps full-text expansion independent of a pending collapsed refresh", async () => {
  const store = useDiffStore();
  m.diffFile.mockResolvedValueOnce({
    ...result(),
    leftText: null,
    rightText: null,
  });
  await store.openFileDiff("file.txt");
  const old = deferred(),
    current = deferred();
  m.diffFile.mockReturnValueOnce(old.promise).mockReturnValue(current.promise);
  const refreshing = store.reloadTab(store.activeId!);
  const expanding = store.setCollapseUnchanged(store.activeId!, false);
  expect(m.diffFile).toHaveBeenLastCalledWith(
    expect.objectContaining({ includeTexts: true }),
  );
  old.resolve({ ...result("obsolete"), leftText: null, rightText: null });
  await refreshing;
  const reopened = store.openFileDiff("file.txt");
  expect(m.diffFile).toHaveBeenCalledTimes(3);
  current.resolve(result("full text"));
  await Promise.all([expanding, reopened]);
  expect(store.tabs[0]?.result?.rightText).toBe("full text");
  expect(store.tabs[0]?.textsLoaded).toBe(true);
});

it("keeps different revision and rename targets independent", async () => {
  const store = useDiffStore(),
    response = deferred();
  m.diffFileAt.mockReturnValue(response.promise);
  const pending = [
    store.openRevDiff("file.txt", sha, other),
    store.openRevDiff("file.txt", other, sha),
    store.openRevDiff("file.txt", sha, other, "old.txt"),
  ];
  expect(store.tabs).toHaveLength(3);
  expect(m.diffFileAt).toHaveBeenCalledTimes(3);
  response.resolve(result());
  await Promise.all(pending);
});

it.each(kinds)("keeps completed %s reopen behavior", async (kind) => {
  const store = useDiffStore();
  await open(store, kind);
  await open(store, kind);
  expect(backend(kind)).toHaveBeenCalledTimes(kind === "mutable" ? 2 : 1);
});
