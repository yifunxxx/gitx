import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { nextTick, watch } from "vue";
import { useDiffStore } from "./diffStore";

const { stagingDiff } = vi.hoisted(() => ({ stagingDiff: vi.fn() }));

vi.mock("@/lib/backend", () => ({
  getBackend: () => ({
    diffFile: vi.fn(async ({ filePath }: { filePath: string }) => ({
      path: filePath,
      leftLabel: "Staged",
      rightLabel: "Local",
      leftText: null,
      rightText: null,
      binary: false,
      tooLarge: false,
      hunks: [
        {
          index: 0,
          header: "@@ -1,1 +1,2 @@",
          oldStart: 1,
          oldLines: 1,
          newStart: 1,
          newLines: 2,
          lines: [" a", "+b"],
        },
      ],
      encoding: "utf-8",
      eolMismatch: false,
    })),
    diffFileAt: vi.fn(),
    stagingDiff,
  }),
}));

vi.mock("./workspaceStore", () => ({
  useWorkspaceStore: () => ({
    repoPath: "/tmp/demo",
    repoId: "demo",
    navigationToken: () => 1,
  }),
}));

vi.mock("./layoutStore", () => ({
  useLayoutStore: () => ({
    activeEditorKind: "welcome",
  }),
}));

describe("diffStore reactivity (GIT-34)", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it("notifies watchers when IPC result lands without a tab flip", async () => {
    const diffs = useDiffStore();
    const seen: Array<string | null | undefined> = [];
    watch(
      () => diffs.tabs.find((t) => t.id === diffs.activeId)?.result?.path,
      (p) => {
        seen.push(p);
      },
      { immediate: true },
    );

    await diffs.openFileDiff("A.java", "index", "worktree");
    await nextTick();

    expect(diffs.activeId).toBe("index:worktree:A.java");
    expect(diffs.tabs[0]?.result?.path).toBe("A.java");
    // Watcher must fire from patchTab — not only after an unrelated remount.
    expect(seen).toContain("A.java");
    expect(diffs.tabs[0]?.contentVersion).toBeGreaterThan(0);
  });

  it("reactivates cached file tabs without changing their content versions", async () => {
    const diffs = useDiffStore();
    await diffs.openFileDiff("A.java", "index", "worktree");
    await diffs.openFileDiff("B.java", "index", "worktree");
    const versions = diffs.tabs.map((tab) => tab.contentVersion);
    await diffs.openFileDiff("A.java", "index", "worktree"); // cached
    expect(diffs.activeId).toBe("index:worktree:A.java");
    expect(diffs.tabs.map((tab) => tab.contentVersion)).toEqual(versions);
  });
});

function comparison(path: string) {
  const side = { path, leftLabel: "A", rightLabel: "B", leftText: "before", rightText: "after",
    binary: false, tooLarge: false, hunks: [], encoding: "utf-8", eolMismatch: false };
  return { headToIndex: side, indexToLocal: side };
}

it("reuses the grouped staging tab while navigating and drops the old file response", async () => {
  setActivePinia(createPinia());
  const diffs = useDiffStore();
  let finishFirst!: (value: ReturnType<typeof comparison>) => void;
  stagingDiff.mockReset().mockImplementation(({ filePath }: { filePath: string }) => {
    if (filePath === "a.txt" && !finishFirst) return new Promise(resolve => { finishFirst = resolve; });
    return Promise.resolve(comparison(filePath));
  });
  const chain = [{ path: "a.txt" }, { path: "dir/b.txt", headPath: "old-b.txt" }];
  const firstRead = diffs.openStagingDiff("a.txt", undefined, undefined, chain);
  const tabId = diffs.activeId!;
  await diffs.moveStagingFile(tabId, 1);
  expect(stagingDiff).toHaveBeenLastCalledWith({ path: "/tmp/demo", filePath: "dir/b.txt", headPath: "old-b.txt", indexPath: null });
  expect(diffs.tabs).toHaveLength(1);
  expect(diffs.tabs[0]).toMatchObject({ id: tabId, path: "dir/b.txt", title: "b.txt", staging: { reveal: "first" } });
  finishFirst(comparison("a.txt"));
  await firstRead;
  expect(diffs.tabs[0]?.staging?.result?.headToIndex.path).toBe("dir/b.txt");
  await diffs.moveStagingFile(tabId, 1); // End of the selection does not wrap.
  expect(stagingDiff).toHaveBeenCalledTimes(2);
  await diffs.moveStagingFile(tabId, -1);
  expect(diffs.tabs[0]).toMatchObject({ id: tabId, path: "a.txt", staging: { reveal: "last" } });
  expect(diffs.tabs[0]?.staging?.result?.headToIndex.path).toBe("a.txt");
});
