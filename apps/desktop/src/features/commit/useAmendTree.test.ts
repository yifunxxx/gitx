import { flushPromises } from "@vue/test-utils";
import { effectScope, reactive } from "vue";
import { expect, it, vi } from "vitest";
import type { ChangedFile, CommitDetails } from "@/lib/backend/bindings";
import { useAmendTree } from "./useAmendTree";

const mocks = vi.hoisted(() => ({ commit: {} as any, workspace: {} as any,
  changes: {} as any, details: vi.fn(), files: vi.fn() }));
vi.mock("@/stores/commitStore", () => ({ useCommitStore: () => mocks.commit }));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => mocks.changes }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/lib/backend", () => ({ getBackend: () => ({ logCommitDetails: mocks.details, logChangedFiles: mocks.files }) }));

it("reads immutable historical files and ignores slower results from a previous target or workspace", async () => {
  mocks.commit = reactive({ amend: false, earlierAmend: null });
  mocks.workspace = reactive({ isRepo: true, repoPath: "/one", repoId: "one", navigation: 0,
    navigationToken: () => mocks.workspace.navigation });
  mocks.details.mockImplementation(({ sha }) => Promise.resolve({ sha: sha === "HEAD" ? "latest" : sha,
    subject: `Commit ${sha}`, parents: [] } satisfies Partial<CommitDetails>));
  let settle!: (files: ChangedFile[]) => void;
  mocks.files.mockImplementation(({ sha }) => sha === "latest"
    ? new Promise<ChangedFile[]>(resolve => { settle = resolve; })
    : Promise.resolve([{ path: "new.txt", origPath: "old.txt", status: "R100" }]));
  const scope = effectScope();
  try {
    const model = scope.run(useAmendTree)!;
    expect(model.value).toBeNull();
    mocks.commit.amend = true;
    await flushPromises();
    expect(mocks.files).toHaveBeenCalledWith({ path: "/one", sha: "latest" });
    mocks.commit.earlierAmend = { target: { oid: "older", expectedHead: { oid: "latest" } } };
    await flushPromises();
    expect(model.value).toMatchObject({ state: "ready", sha: "older", parent: "EMPTY",
      files: [{ path: "new.txt", origPath: "old.txt", kind: "renamed" }] });
    settle([{ path: "stale.txt", origPath: null, status: "A" }]);
    await flushPromises();
    expect(model.value).toMatchObject({ state: "ready", sha: "older" });
    mocks.workspace.navigation++;
    expect(model.value).toMatchObject({ state: "loading" });
    mocks.commit.amend = false;
    await flushPromises();
    expect(model.value).toBeNull();
  } finally { scope.stop(); }
});
