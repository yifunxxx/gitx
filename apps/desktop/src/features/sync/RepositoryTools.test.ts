import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { mount, flushPromises, enableAutoUnmount } from "@vue/test-utils";
import LfsDialog from "./LfsDialog.vue";
import SubmodulesDialog from "./SubmodulesDialog.vue";
const m = vi.hoisted(() => ({
  gitLfs: vi.fn(),
  manageSubmodules: vi.fn(),
  refresh: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m }));
vi.mock("@/stores/workspaceStore", () => ({
  useWorkspaceStore: () => ({
    repoPath: "root",
    repoId: "one",
    isRepo: true,
    navigationToken: () => 1,
  }),
}));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => m }));
vi.mock("@/composables/useConfirm", () => ({ confirmDialog: m.confirm }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (s: string) => s }) }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (s: string) => s } } }));
enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.resetAllMocks();
});
it("loads only LFS diagnostics on open, tracks and requires push approval", async () => {
  m.gitLfs.mockImplementation(async ({ operation: o }) =>
    o.action === "version" ? "git-lfs" : o.action === "remotes" ? "upstream\norigin" : "*.psd",
  );
  const w = mount(LfsDialog);
  await flushPromises();
  const click = (label: string) =>
    w
      .findAll("button")
      .find((b) => b.text() === label)!
      .trigger("click");
  expect(m.gitLfs.mock.calls.map(([req]) => req.operation.action)).toEqual([
    "version",
    "remotes",
    "rules",
  ]);
  await w.get("input").setValue("*.psd");
  await click("lfs.track");
  await flushPromises();
  expect(m.gitLfs).toHaveBeenCalledWith({
    path: "root",
    operation: { action: "track", pattern: "*.psd" },
  });
  expect(m.refresh).toHaveBeenCalled();
  m.confirm.mockResolvedValue(false);
  await click("lfs.push");
  await flushPromises();
  expect(m.gitLfs.mock.calls.some(([req]) => req.operation.action === "push")).toBe(false);
  m.confirm.mockResolvedValue(true);
  await click("lfs.push");
  await flushPromises();
  expect(m.gitLfs).toHaveBeenCalledWith({
    path: "root",
    operation: { action: "push", remote: "origin" },
  });
});
it("reports an unavailable LFS executable and lets the user refresh", async () => {
  m.gitLfs.mockRejectedValueOnce(new Error("missing binary")).mockResolvedValue("git-lfs");
  const w = mount(LfsDialog);
  await flushPromises();
  expect(w.get('[role="alert"]').text()).toContain("lfs.missing");
  await w.get("button").trigger("click");
  await flushPromises();
  expect(w.find("input").exists()).toBe(true);
});
it("registers only the selected declaration and adds a nested repository", async () => {
  m.manageSubmodules.mockResolvedValue(["libs/one", "libs/two"]);
  const w = mount(SubmodulesDialog);
  await flushPromises();
  await w
    .findAll("button")
    .filter((b) => b.text() === "modules.init")[1]!
    .trigger("click");
  await flushPromises();
  expect(m.manageSubmodules).toHaveBeenCalledWith({
    path: "root",
    operation: { action: "init", target: "libs/two" },
  });
  await w.findAll("input")[0]!.setValue("https://example.org/test.git");
  await w.findAll("input")[1]!.setValue("libs/test");
  await w.get("form").trigger("submit");
  await flushPromises();
  expect(m.manageSubmodules).toHaveBeenCalledWith({
    path: "root",
    operation: { action: "add", target: "libs/test", url: "https://example.org/test.git" },
  });
  expect(m.refresh).toHaveBeenCalled();
});
