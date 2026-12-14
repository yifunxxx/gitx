import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { openStartupTarget } from "./openStartupTarget";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const m = vi.hoisted(() => ({
  openRecent: vi.fn(async () => undefined),
  open: vi.fn(async () => undefined),
  revealPath: vi.fn(async () => true),
}));

vi.mock("@/composables/useWorkspaceOpen", () => ({
  createWorkspaceOpen: () => ({ openRecent: m.openRecent }),
}));
vi.mock("@/stores/fileViewerStore", () => ({
  useFileViewerStore: () => ({ open: m.open }),
}));
vi.mock("@/stores/fileTreeStore", () => ({
  useFileTreeStore: () => ({ revealPath: m.revealPath }),
}));

let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  vi.resetAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
});
afterEach(() => disposePinia(pinia));

it("opens a dragged folder in this window", async () => {
  await openStartupTarget({ path: "C:/repo", focusFile: null }, (key) => key);
  expect(m.openRecent).toHaveBeenCalledWith("C:/repo", { forceHere: true });
  expect(m.open).not.toHaveBeenCalled();
  expect(m.revealPath).not.toHaveBeenCalled();
});

it("opens the repository for a dragged file then focuses it", async () => {
  m.openRecent.mockImplementation(async () => {
    const workspace = useWorkspaceStore();
    workspace.folderPath = "C:/repo";
    workspace.isRepo = true;
    workspace.toplevel = "C:/repo";
  });
  await openStartupTarget({ path: "C:/repo", focusFile: "src/main.rs" }, (key) => key);
  expect(m.openRecent).toHaveBeenCalledWith("C:/repo", { forceHere: true });
  expect(m.open).toHaveBeenCalledWith("src/main.rs");
  expect(m.revealPath).toHaveBeenCalledWith("src/main.rs");
});

it("reuses an already open workspace and only focuses the file", async () => {
  const workspace = useWorkspaceStore();
  workspace.folderPath = "C:/repo";
  await openStartupTarget({ path: "C:/repo", focusFile: "readme.md" }, (key) => key);
  expect(m.openRecent).not.toHaveBeenCalled();
  expect(m.open).toHaveBeenCalledWith("readme.md");
  expect(m.revealPath).toHaveBeenCalledWith("readme.md");
});
