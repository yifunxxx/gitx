import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia, type Pinia } from "pinia";
import { reactive } from "vue";
import { useHistoryStore } from "./historyStore";
import type { HistoryCommit } from "@/lib/backend";

const m = vi.hoisted(() => ({
  ws: {} as any,
  backend: { fileHistory: vi.fn(), diffFileAt: vi.fn() },
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m.backend }));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("./layoutStore", () => ({ useLayoutStore: () => ({}) }));
vi.mock("./diffStore", () => ({ useDiffStore: () => ({}) }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));

function commit(index: number): HistoryCommit {
  return {
    sha: String(index),
    shortSha: String(index),
    parents: [String(index + 1)],
    subject: `History ${index}`,
    author: "QA",
    authorEmail: "qa@example.invalid",
    authorTime: index,
    pathAtCommit: index < 120 ? "new.txt" : "old.txt",
    status: index === 119 ? "R" : "M",
    origPath: index === 119 ? "old.txt" : null,
  };
}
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
let rows: HistoryCommit[];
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
  rows = Array.from({ length: 230 }, (_, index) => commit(index));
  m.backend.fileHistory.mockImplementation(async ({ offset, limit }) => ({
    commits: rows.slice(offset, offset + limit),
    nextOffset: Math.min(rows.length, offset + limit),
    truncated: offset + limit < rows.length,
  }));
  m.backend.diffFileAt.mockImplementation(async ({ filePath }) => ({
    path: filePath,
    hunks: [],
    binary: false,
    tooLarge: false,
  }));
});
afterEach(() => disposePinia(pinia));
async function ready(allBranches = false) {
  const store = useHistoryStore();
  await store.openFileHistory("new.txt", allBranches);
  const tab = store.tabs[0]!;
  await store.select(tab, "50");
  return { store, tab };
}

it.each([false, true])(
  "reads and verifies the preceding boundary with allBranches=%s",
  async (allBranches) => {
    const { store, tab } = await ready(allBranches);
    const selected = tab.diff;
    await store.load(tab, false);
    expect(m.backend.fileHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: 99, limit: 101, allBranches }),
    );
    expect(tab.commits.map((c) => c.sha)).toEqual(rows.slice(0, 200).map((c) => c.sha));
    expect(tab.commits[119]).toMatchObject({
      status: "R",
      origPath: "old.txt",
      pathAtCommit: "new.txt",
    });
    expect(tab.commits[120]?.pathAtCommit).toBe("old.txt");
    expect(tab.diff).toBe(selected);
    expect(tab.selectedSha).toBe("50");
    expect(tab.nextOffset).toBe(200);
  },
);

it.each(["remove", "insert", "rewrite", "empty"])(
  "rejects a %s history shift without losing the loaded selection or diff",
  async (change) => {
    const { store, tab } = await ready();
    const before = tab.commits;
    const selected = tab.diff;
    if (change === "remove") rows = rows.slice(1);
    else if (change === "insert") rows = [commit(-1), ...rows];
    else if (change === "rewrite") rows = rows.map((c, index) => (index === 99 ? commit(999) : c));
    else rows = [];
    await store.load(tab, false);
    expect(tab.error).toBe("history.historyChanged");
    expect(tab.commits).toBe(before);
    expect(tab.nextOffset).toBe(100);
    expect(tab.truncated).toBe(true);
    expect(tab.selectedSha).toBe("50");
    expect(tab.diff).toBe(selected);
    expect(tab.loading).toBe(false);
  },
);

it.each(["path", "rename", "parents"])(
  "rejects changed boundary %s under the same SHA",
  async (kind) => {
    const { store, tab } = await ready();
    const old = rows[99]!;
    rows[99] = {
      ...old,
      ...(kind === "path"
        ? { pathAtCommit: "elsewhere.txt" }
        : kind === "rename"
          ? { origPath: "previous.txt", status: "R" }
          : { parents: ["replacement"] }),
    };
    await store.load(tab, false);
    expect(tab.error).toBe("history.historyChanged");
    expect(tab.commits).toHaveLength(100);
    expect(tab.nextOffset).toBe(100);
  },
);

it("rejects repeated commits beyond the boundary instead of silently dropping them", async () => {
  const { store, tab } = await ready();
  rows[105] = rows[20]!;
  await store.load(tab, false);
  expect(tab.error).toBe("history.historyChanged");
  expect(tab.commits).toHaveLength(100);
});

it.each(["offset", "no progress"])(
  "rejects a malformed %s page and preserves retry",
  async (kind) => {
    const { store, tab } = await ready();
    m.backend.fileHistory.mockResolvedValueOnce({
      commits: kind === "offset" ? [rows[99], rows[100]] : [rows[99]],
      nextOffset: 100,
      truncated: true,
    });
    await store.load(tab, false);
    expect(tab.error).toBe("history.historyChanged");
    expect(tab.commits).toHaveLength(100);
    expect(tab.nextOffset).toBe(100);
    expect(tab.truncated).toBe(true);
  },
);

it("allows a boundary-only final page without repeating a commit", async () => {
  const { store, tab } = await ready();
  rows = rows.slice(0, 100);
  const before = tab.commits;
  await store.load(tab, false);
  expect(tab.error).toBeNull();
  expect(tab.commits).toBe(before);
  expect(tab.nextOffset).toBe(100);
  expect(tab.truncated).toBe(false);
  await store.load(tab, false);
  expect(m.backend.fileHistory).toHaveBeenCalledTimes(2);
});

it("reads the stable history to its end without gaps or duplicate commits", async () => {
  const { store, tab } = await ready();
  while (tab.truncated) await store.load(tab, false);
  expect(tab.commits).toEqual(rows);
  expect(tab.nextOffset).toBe(230);
  expect(tab.error).toBeNull();
  expect(m.backend.fileHistory.mock.calls.map(([req]) => [req.offset, req.limit])).toEqual([
    [0, 100],
    [99, 101],
    [199, 101],
  ]);
});

it("allows a transient failure to retry the same boundary", async () => {
  const { store, tab } = await ready();
  m.backend.fileHistory.mockRejectedValueOnce(new Error("read failed"));
  await store.load(tab, false);
  expect(tab.error).toBe("read failed");
  await store.load(tab, false);
  expect(tab.commits).toEqual(rows.slice(0, 200));
  expect(tab.error).toBeNull();
  expect(m.backend.fileHistory.mock.calls.slice(1).map(([req]) => req.offset)).toEqual([99, 99]);
});

it("refreshes the changed history after rejecting a shifted next page", async () => {
  const { store, tab } = await ready();
  rows = rows.slice(1);
  await store.load(tab, false);
  expect(tab.error).toBe("history.historyChanged");
  await store.load(tab, true);
  while (tab.truncated) await store.load(tab, false);
  expect(tab.error).toBeNull();
  expect(tab.commits).toEqual(rows);
  expect(tab.nextOffset).toBe(229);
  expect(tab.selectedSha).toBe("1");
});

it("keeps a selection made while a verified page is pending", async () => {
  const { store, tab } = await ready();
  const pending = deferred();
  m.backend.fileHistory.mockReturnValueOnce(pending.promise);
  const load = store.load(tab, false);
  await store.select(tab, "75");
  const selected = tab.diff;
  pending.resolve({ commits: rows.slice(99, 200), nextOffset: 200, truncated: true });
  await load;
  expect(tab.selectedSha).toBe("75");
  expect(tab.diff).toBe(selected);
  expect(tab.commits).toHaveLength(200);
});

it.each(["close", "navigation", "filter", "dispose"])(
  "does not append a checked old page after %s",
  async (change) => {
    const { store, tab } = await ready();
    const pending = deferred();
    m.backend.fileHistory.mockReturnValueOnce(pending.promise);
    const load = store.load(tab, false);
    if (change === "close") store.closeTab(tab.id);
    else if (change === "navigation") m.ws.generation++;
    else if (change === "dispose") store.$dispose();
    else await store.toggleAllBranches(tab.id);
    const before = tab.commits;
    pending.resolve({ commits: rows.slice(99, 200), nextOffset: 200, truncated: true });
    await load;
    expect(tab.commits).toBe(before);
    expect(tab.commits).toHaveLength(100);
  },
);

it("rejects duplicates inside the new page as well as previously loaded duplicates", async () => {
  const { store, tab } = await ready();
  rows[110] = rows[105]!;
  await store.load(tab, false);
  expect(tab.error).toBe("history.historyChanged");
  expect(tab.commits).toHaveLength(100);
});
