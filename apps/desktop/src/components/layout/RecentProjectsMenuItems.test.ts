import { enableAutoUnmount, mount } from "@vue/test-utils";
import { reactive, ref } from "vue";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import RecentProjectsMenuItems from "./RecentProjectsMenuItems.vue";
import { i18n } from "@/i18n";

const mocks = vi.hoisted(() => ({ workspace: {} as any, openRecent: vi.fn(), openFolder: vi.fn() }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/composables/useWorkspaceOpen", () => ({
  useWorkspaceOpen: () => ({ pending: ref(false), openRecent: mocks.openRecent, openFolder: mocks.openFolder }),
}));

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.clearAllMocks();
  i18n.global.locale.value = "en";
  mocks.workspace = reactive({
    folderPath: "E:/git/current-project",
    branch: { detached: false, head: "main" },
    recent: ["e:\\git\\CURRENT-project\\", "E:/git/other-project", "e:\\git\\other-project"],
  });
});

it("shows the current project separately, keeps its branch, and deduplicates recent Windows paths", async () => {
  const wrapper = mount(RecentProjectsMenuItems, { global: { plugins: [i18n] } });
  expect(wrapper.get("[data-current-project-path]").text()).toBe("E:/git/current-project");
  expect(wrapper.text()).toContain("main");
  const rows = wrapper.findAll('button[aria-label]');
  expect(rows.map((row) => row.attributes("aria-label"))).toEqual(["E:/git/other-project"]);
  await rows[0]!.trigger("click");
  expect(wrapper.emitted("close")).toHaveLength(1);
  expect(mocks.openRecent).toHaveBeenCalledExactlyOnceWith("E:/git/other-project");
});

it("routes create, open and clone through the existing actions, without a remote development entry", async () => {
  mocks.workspace.folderPath = null;
  const wrapper = mount(RecentProjectsMenuItems, { global: { plugins: [i18n] } });
  expect(wrapper.find("[data-current-project-path]").exists()).toBe(false);
  const commands = wrapper.findAll('button[role="menuitem"]:not([aria-label])');
  expect(commands).toHaveLength(3);
  for (const command of commands) await command.trigger("click");
  expect(wrapper.emitted("action")).toEqual([["Git.Init"], ["Git.Clone"]]);
  expect(mocks.openFolder).toHaveBeenCalledOnce();
  expect(wrapper.emitted("close")).toHaveLength(3);
});
