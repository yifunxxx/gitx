import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { createWorkspaceOpen } from "./useWorkspaceOpen";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const m = vi.hoisted(() => ({
  choose: vi.fn(async () => "here" as const),
  openFolder: vi.fn(async (req: { path: string }) => ({
    path: req.path,
    isRepo: true,
    gitDir: `${req.path}/.git`,
    commonDir: `${req.path}/.git`,
    toplevel: req.path,
    isWorktree: false,
    wsl: null,
    roots: [],
  })),
  begin: vi.fn(() => "job"),
  finished: vi.fn(),
  refreshChanges: vi.fn(async () => undefined),
  loadLog: vi.fn(async () => undefined),
  refreshBranches: vi.fn(async () => undefined),
}));

vi.mock("@/composables/useOpenProjectChoice", () => ({
  chooseOpenProjectTarget: m.choose,
}));
vi.mock("@/lib/backend", () => ({
  getBackend: () => ({
    workspaceOpen: m.openFolder,
    workspaceRecent: async () => ({ paths: [] }),
  }),
}));
vi.mock("@/stores/changesStore", () => ({
  useChangesStore: () => ({ refresh: m.refreshChanges }),
}));
vi.mock("@/stores/logStore", () => ({
  useLogStore: () => ({ load: m.loadLog }),
}));
vi.mock("@/stores/branchesStore", () => ({
  useBranchesStore: () => ({ refresh: m.refreshBranches }),
}));
vi.mock("@/stores/jobsStore", () => ({
  useJobsStore: () => ({ begin: m.begin, finished: m.finished }),
}));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn() }));
vi.mock("@/lib/utils", () => ({ isTauri: () => false }));

let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  vi.resetAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
  useWorkspaceStore().folderPath = "C:/current";
});
afterEach(() => disposePinia(pinia));

it("skips the open-target dialog when forceHere is set for desktop drops", async () => {
  await createWorkspaceOpen((key) => key).openRecent("C:/dropped", { forceHere: true });
  expect(m.choose).not.toHaveBeenCalled();
  expect(m.openFolder).toHaveBeenCalledWith({ path: "C:/dropped" });
  expect(useWorkspaceStore().folderPath).toBe("C:/dropped");
});
