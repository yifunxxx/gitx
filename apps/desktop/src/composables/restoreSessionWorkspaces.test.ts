import { beforeEach, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { restoreSessionWorkspaces } from "./restoreSessionWorkspaces";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const m = vi.hoisted(() => ({
  take: vi.fn(),
  openRecent: vi.fn(),
  openNew: vi.fn(),
  toast: vi.fn(),
  isTauri: vi.fn(() => true),
}));

vi.mock("@/lib/utils", () => ({ isTauri: () => m.isTauri() }));
vi.mock("@/lib/backend", () => ({
  getBackend: () => ({
    sessionTakeRestore: m.take,
    appOpenNewWindow: m.openNew,
  }),
}));
vi.mock("@/composables/useWorkspaceOpen", () => ({
  createWorkspaceOpen: () => ({ openRecent: m.openRecent }),
}));
vi.mock("@/composables/useToast", () => ({ toast: m.toast }));

beforeEach(() => {
  vi.resetAllMocks();
  m.isTauri.mockReturnValue(true);
  setActivePinia(createPinia());
});

const t = (key: string) => key;

it("opens the first session path here and spawns the rest in new windows", async () => {
  m.take.mockResolvedValue({ paths: ["/a", "/b", "/c"] });
  m.openRecent.mockImplementation(async () => {
    useWorkspaceStore().folderPath = "/a";
  });
  m.openNew.mockResolvedValue(null);

  await restoreSessionWorkspaces(t);

  expect(m.openRecent).toHaveBeenCalledExactlyOnceWith("/a", { forceHere: true });
  expect(m.openNew).toHaveBeenCalledTimes(2);
  expect(m.openNew).toHaveBeenNthCalledWith(1, "/b");
  expect(m.openNew).toHaveBeenNthCalledWith(2, "/c");
  expect(m.toast).not.toHaveBeenCalled();
});

it("skips missing paths with a toast and still restores the remaining projects", async () => {
  m.take.mockResolvedValue({ paths: ["/gone", "/ok", "/also-gone"] });
  m.openRecent.mockImplementation(async (path: string) => {
    if (path === "/ok") useWorkspaceStore().folderPath = "/ok";
  });
  m.openNew.mockRejectedValueOnce(new Error("not an absolute directory"));

  await restoreSessionWorkspaces(t);

  expect(m.openRecent).toHaveBeenNthCalledWith(1, "/gone", { forceHere: true });
  expect(m.openRecent).toHaveBeenNthCalledWith(2, "/ok", { forceHere: true });
  expect(m.openNew).toHaveBeenCalledExactlyOnceWith("/also-gone");
  expect(m.toast).toHaveBeenCalledTimes(2);
  expect(m.toast.mock.calls[0]![0]).toMatchObject({
    title: "welcome.sessionPathMissing",
    description: "/gone",
  });
  expect(m.toast.mock.calls[1]![0]).toMatchObject({
    title: "welcome.sessionPathMissing",
    description: "/also-gone",
  });
});

it("does nothing when the previous session was empty", async () => {
  m.take.mockResolvedValue({ paths: [] });
  await restoreSessionWorkspaces(t);
  expect(m.openRecent).not.toHaveBeenCalled();
  expect(m.openNew).not.toHaveBeenCalled();
});

it("skips restore outside the desktop shell", async () => {
  m.isTauri.mockReturnValue(false);
  await restoreSessionWorkspaces(t);
  expect(m.take).not.toHaveBeenCalled();
});
