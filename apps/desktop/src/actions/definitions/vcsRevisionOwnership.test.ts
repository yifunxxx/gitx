import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { flushPromises } from "@vue/test-utils";
import { registerVcsActions } from "./vcs";
import { runAction } from "../registry";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useCompareStore } from "@/stores/compareStore";
import { useRepoAtRevStore } from "@/stores/repoAtRevStore";
import { useLayoutStore } from "@/stores/layoutStore";

const m = vi.hoisted(() => ({
  listRefs: vi.fn(),
  diffRefs: vi.fn(),
  logQuery: vi.fn(),
  treeList: vi.fn(),
  revisionResolve: vi.fn(),
  workspaceOpen: vi.fn(),
  workspaceRecent: vi.fn(),
  prompt: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m }));
vi.mock("@/composables/useConfirm", () => ({ promptDialog: m.prompt, confirmDialog: vi.fn() }));

const ids = { compare: "Git.Compare.With.Branch", browse: "Vcs.ShowRepositoryAtRevision" };
const kinds = ["compare", "browse"] as const;
const navigations = [
  "other-folder",
  "same-folder",
  "active-root",
  "root-roundtrip",
  "pending-open",
] as const;
type Kind = (typeof kinds)[number];
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const root = (path: string) => ({
  id: path,
  worktreeRoot: path,
  gitDir: `${path}/.git`,
  commonDir: `${path}/.git`,
  isWorktree: false,
  displayName: path,
  color: "#000",
  isSubmodule: false,
});
const opened = (path: string) => ({
  path,
  isRepo: true,
  gitDir: `${path}/.git`,
  toplevel: path,
  roots: [root(path), root(`${path}/nested`)],
});
let pinia: ReturnType<typeof createPinia>;
const pending: Promise<unknown>[] = [];
const releases: Array<() => void> = [];
function run(kind: Kind) {
  const task = runAction(ids[kind], {
    repoIds: [],
    selection: {},
    source: "popup",
    place: "global",
    folderPath: useWorkspaceStore().folderPath,
  });
  pending.push(task);
  void task.catch(() => {});
  return task;
}
beforeEach(async () => {
  vi.resetAllMocks();
  m.revisionResolve.mockImplementation(async ({ rev }) => rev);
  localStorage.clear();
  pinia = createPinia();
  setActivePinia(pinia);
  m.workspaceOpen.mockImplementation(async ({ path }) => opened(path));
  m.workspaceRecent.mockResolvedValue({ paths: [] });
  m.listRefs.mockResolvedValue(["refs/heads/topic"]);
  m.prompt.mockResolvedValue("  refs/heads/topic  ");
  m.diffRefs.mockImplementation(async ({ left, right }) => ({ left, right, files: [] }));
  m.logQuery.mockResolvedValue({ commits: [] });
  m.treeList.mockResolvedValue([]);
  await useWorkspaceStore().openFolder("A");
  useCompareStore();
  useRepoAtRevStore();
  useLayoutStore().activeEditorKind = "welcome";
  registerVcsActions();
});
afterEach(async () => {
  for (const release of releases.splice(0)) release();
  await Promise.allSettled(pending.splice(0));
  disposePinia(pinia);
});
async function navigate(mode: (typeof navigations)[number]) {
  const ws = useWorkspaceStore();
  if (mode === "other-folder") await ws.openFolder("B");
  else if (mode === "same-folder") await ws.openFolder("A");
  else if (mode === "pending-open") {
    const opening = deferred<ReturnType<typeof opened>>();
    m.workspaceOpen.mockReturnValueOnce(opening.promise);
    pending.push(ws.openFolder("B"));
    releases.push(() => opening.resolve(opened("B")));
  } else {
    ws.setActiveRepo("A/nested");
    if (mode === "root-roundtrip") ws.setActiveRepo("A");
  }
}
function expectUntouched() {
  expect(m.diffRefs).not.toHaveBeenCalled();
  expect(m.logQuery).not.toHaveBeenCalled();
  expect(m.treeList).not.toHaveBeenCalled();
  expect(useCompareStore().tabs).toHaveLength(0);
  expect(useRepoAtRevStore().tabs).toHaveLength(0);
  expect(useLayoutStore().activeEditorKind).toBe("welcome");
}

it.each(navigations)(
  "does not open an old comparison prompt after %s while reading refs",
  async (mode) => {
    const refs = deferred<string[]>();
    m.listRefs.mockReturnValueOnce(refs.promise);
    const task = run("compare");
    await navigate(mode);
    refs.resolve(["refs/heads/old"]);
    await task;
    expect(m.listRefs).toHaveBeenCalledWith({ path: "A" });
    expect(m.prompt).not.toHaveBeenCalled();
    expectUntouched();
  },
);

it.each(kinds.flatMap((kind) => navigations.map((mode) => ({ kind, mode }))))(
  "ignores old $kind prompt after $mode",
  async ({ kind, mode }) => {
    const prompt = deferred<string | null>();
    m.prompt.mockReturnValueOnce(prompt.promise);
    const task = run(kind);
    await flushPromises();
    expect(m.prompt).toHaveBeenCalledOnce();
    await navigate(mode);
    prompt.resolve("refs/heads/old");
    await task;
    expectUntouched();
  },
);

it.each(kinds)("keeps normal %s input and cancellation", async (kind) => {
  await run(kind);
  if (kind === "compare")
    expect(m.diffRefs).toHaveBeenCalledWith({
      path: "A",
      repoId: "A",
      left: "HEAD",
      right: "refs/heads/topic",
    });
  else expect(m.treeList).toHaveBeenCalledWith({ path: "A", rev: "refs/heads/topic", dir: "" });
  const calls = m.diffRefs.mock.calls.length + m.treeList.mock.calls.length;
  m.prompt.mockResolvedValueOnce(null);
  await run(kind);
  expect(m.diffRefs.mock.calls.length + m.treeList.mock.calls.length).toBe(calls);
});

it("ignores refs errors from an abandoned source but reports current-source failures", async () => {
  const refs = deferred<string[]>();
  m.listRefs.mockReturnValueOnce(refs.promise);
  const task = run("compare");
  await navigate("other-folder");
  refs.reject(new Error("old refs failed"));
  await expect(task).resolves.toBeUndefined();
  expect(m.prompt).not.toHaveBeenCalled();
  expectUntouched();
  m.listRefs.mockRejectedValueOnce(new Error("current refs failed"));
  await expect(run("compare")).rejects.toThrow("current refs failed");
});
