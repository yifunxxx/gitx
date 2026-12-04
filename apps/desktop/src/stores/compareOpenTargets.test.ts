import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { reactive } from "vue";
import { useCompareStore } from "./compareStore";

const m = vi.hoisted(() => ({
  ws: {} as any,
  layout: {} as any,
  diffRefs: vi.fn(),
  diffCombined: vi.fn(),
  logQuery: vi.fn(),
  openRevDiff: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m }));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("./layoutStore", () => ({ useLayoutStore: () => m.layout }));
vi.mock("./diffStore", () => ({ useDiffStore: () => ({ openRevDiff: m.openRevDiff }) }));

const left = "refs/heads/main",
  right = "refs/heads/topic";
const kinds = ["commits", "refs", "local"] as const;
type Kind = (typeof kinds)[number];
function deferred() {
  let resolve!: (value: any) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<any>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const result = (left: string, right: string) => ({
  left,
  right,
  files: [{ path: "added.txt", origPath: null, status: left === "refs/heads/main" ? "A" : "D" }],
});
let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  vi.resetAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
  m.ws = reactive({
    repoPath: "fixture",
    repoId: "fixture",
    isRepo: true,
    navigationToken: () => 0,
  });
  m.layout = reactive({ activeEditorKind: "welcome" });
  m.diffRefs.mockImplementation(async ({ left, right }) => result(left, right));
  m.logQuery.mockImplementation(async ({ filters }) => ({
    commits: [{ sha: filters.revisions[0] }],
  }));
});
afterEach(() => disposePinia(pinia));
function open(kind: Kind) {
  const s = useCompareStore();
  return kind === "local"
    ? s.compareWithLocal(left)
    : kind === "refs"
      ? s.compareRefs(left, right)
      : s.compareVersions(left, right);
}

it.each(kinds)(
  "reopening %s from its original action restores the requested direction in the same tab",
  async (kind) => {
    const s = useCompareStore();
    const tab = (await open(kind))!;
    const target = kind === "local" ? "WORKTREE" : right;
    await s.swap(tab.id);
    expect(tab.files[0]?.status).toBe("D");
    m.layout.activeEditorKind = "history";
    expect(await open(kind)).toBe(tab);
    expect(m.diffRefs).toHaveBeenLastCalledWith({
      repoId: "fixture",
      path: "fixture",
      left,
      right: target,
    });
    expect([tab.left, tab.right, tab.mode]).toEqual([left, target, kind]);
    expect(tab.files[0]?.status).toBe("A");
    expect(s.tabs).toHaveLength(1);
    expect(s.activeId).toBe(tab.id);
    expect(m.layout.activeEditorKind).toBe("compare");
    if (kind === "refs") {
      expect(tab.rightOnly[0]?.sha).toBe(`${left}..${right}`);
      expect(tab.leftOnly[0]?.sha).toBe(`${right}..${left}`);
    }
    await s.openFile(tab, "added.txt");
    expect(m.openRevDiff).toHaveBeenLastCalledWith("added.txt", left, target, undefined);
  },
);

it.each(kinds.flatMap((kind) => ["success", "failure"].map((outcome) => ({ kind, outcome }))))(
  "ignores an earlier swapped $outcome after reopening $kind",
  async ({ kind, outcome }) => {
    const s = useCompareStore(),
      tab = (await open(kind))!,
      old = deferred();
    const target = kind === "local" ? "WORKTREE" : right;
    m.diffRefs.mockReturnValueOnce(old.promise);
    const pending = s.swap(tab.id);
    await open(kind);
    if (outcome === "success") old.resolve(result(target, left));
    else old.reject(new Error("earlier swap failed"));
    await pending;
    expect([tab.left, tab.right]).toEqual([left, target]);
    expect(tab.files[0]?.status).toBe("A");
    expect(tab.loading).toBe(false);
    expect(tab.error).toBeNull();
  },
);

it("preserves a user-swapped direction when refreshing or activating the existing tab", async () => {
  const s = useCompareStore(),
    tab = (await open("refs"))!;
  await s.swap(tab.id);
  m.layout.activeEditorKind = "history";
  s.activeId = tab.id;
  m.layout.activeEditorKind = "compare";
  await s.reload(tab);
  expect([tab.left, tab.right]).toEqual([right, left]);
  expect(m.diffRefs).toHaveBeenLastCalledWith(
    expect.objectContaining({ left: right, right: left }),
  );
});

it("publishes the explicitly requested mode before local comparison loading completes", async () => {
  const s = useCompareStore(),
    response = deferred();
  m.diffRefs.mockReturnValueOnce(response.promise);
  const pending = s.compareWithLocal(left);
  const modeWhileLoading = s.tabs[0]!.mode;
  response.resolve(result(left, "WORKTREE"));
  await pending;
  expect(modeWhileLoading).toBe("local");
  await s.compareVersions(left, "WORKTREE");
  expect(s.tabs[0]!.mode).toBe("commits");
});

it("does not attach stale combined output to the comparison reopened in its original direction", async () => {
  const s = useCompareStore(),
    tab = (await open("refs"))!,
    old = deferred();
  await s.swap(tab.id);
  m.diffCombined.mockReturnValueOnce(old.promise);
  const pending = s.showCombined(tab);
  await open("refs");
  old.resolve({ left, right, files: [{ path: "wrong-direction" }] });
  await pending;
  expect([tab.left, tab.right]).toEqual([left, right]);
  expect(tab.combined).toBeNull();
  expect(tab.combinedLoading).toBe(false);
});

it.each(kinds)(
  "shares an in-progress %s opening, then reloads on a later explicit open",
  async (kind) => {
    const s = useCompareStore(),
      response = deferred();
    const target = kind === "local" ? "WORKTREE" : right;
    m.diffRefs.mockReturnValueOnce(response.promise);
    const first = open(kind),
      second = open(kind);
    expect(m.diffRefs).toHaveBeenCalledTimes(1);
    expect(m.logQuery).toHaveBeenCalledTimes(kind === "refs" ? 2 : 0);
    response.resolve(result(left, target));
    const [one, two] = await Promise.all([first, second]);
    expect(one).toBe(two);
    expect(two).toBe(s.tabs[0]);
    await open(kind);
    expect(m.diffRefs).toHaveBeenCalledTimes(2);
  },
);

it("does not coalesce distinct modes that share the same tab id", async () => {
  const s = useCompareStore(),
    old = deferred();
  m.diffRefs.mockReturnValueOnce(old.promise);
  const first = s.compareWithLocal(left);
  const latest = await s.compareVersions(left, "WORKTREE");
  expect(m.diffRefs).toHaveBeenCalledTimes(2);
  expect(latest!.mode).toBe("commits");
  old.resolve(result("stale", "stale"));
  expect(await first).toBeUndefined();
  expect([latest!.left, latest!.right]).toEqual([left, "WORKTREE"]);
});

it("keeps a newer pending reload when an older opening settles", async () => {
  const s = useCompareStore(),
    old = deferred(),
    latest = deferred();
  m.diffRefs.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
  const first = open("refs"),
    tab = s.tabs[0]!;
  const refresh = s.reload(tab);
  old.resolve(result(left, right));
  expect(await first).toBeUndefined();
  const repeat = open("refs");
  expect(m.diffRefs).toHaveBeenCalledTimes(2);
  latest.resolve(result(left, right));
  expect(await refresh).toBe(tab);
  expect(await repeat).toBe(tab);
});
