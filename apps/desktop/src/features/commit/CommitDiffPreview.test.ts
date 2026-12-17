import { afterEach, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { reactive } from "vue";
import CommitDiffPreview from "./CommitDiffPreview.vue";
import CodeMirrorDiff from "@/features/diff/CodeMirrorDiff.vue";

const mocks = vi.hoisted(() => ({ diffFile: vi.fn(), diffFileAt: vi.fn(), changes: {} as any }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/stores/workspaceStore", () => ({
  useWorkspaceStore: () => ({ repoPath: "repo", repoId: "repo-id", navigationToken: () => 0 }),
}));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => mocks.changes }));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks }));

afterEach(() => vi.useRealTimers());

it("uses the selected staging side and drops late results without opening an editor tab", async () => {
  vi.useFakeTimers();
  let finish!: (value: unknown) => void;
  mocks.diffFile.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const latest = [{ header: "newest" }];
  mocks.diffFile.mockResolvedValueOnce({ hunks: latest });
  mocks.changes = reactive({
    selectedPaths: ["old.txt"],
    selectedSection: "unstaged",
    stagingMode: true,
    staged: [],
    unstaged: [],
    pathsForSection: () => ["old.txt", "latest.txt"],
  });
  const wrapper = shallowMount(CommitDiffPreview);
  await vi.advanceTimersByTimeAsync(60);
  expect(mocks.diffFile).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ filePath: "old.txt", left: "index", right: "worktree" }),
  );
  mocks.changes.selectedPaths = ["latest.txt"];
  mocks.changes.selectedSection = "staged";
  await flushPromises();
  await vi.advanceTimersByTimeAsync(60);
  expect(mocks.diffFile).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ filePath: "latest.txt", left: "head", right: "index" }),
  );
  expect(wrapper.getComponent(CodeMirrorDiff).props("hunks")).toEqual(latest);
  finish({ hunks: [{ header: "stale" }] });
  await flushPromises();
  expect(wrapper.getComponent(CodeMirrorDiff).props("hunks")).toEqual(latest);
  wrapper.unmount();
});
