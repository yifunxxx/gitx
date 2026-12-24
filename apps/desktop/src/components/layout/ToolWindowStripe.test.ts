import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { nextTick, reactive } from "vue";
import ToolWindowStripe from "./ToolWindowStripe.vue";
import { useLayoutStore } from "@/stores/layoutStore";
import { i18n } from "@/i18n";
import { endFileDrag, startFileDrag } from "@/features/file-tree/fileDrag";

const mocks = vi.hoisted(() => ({ workspace: {} as any }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));

enableAutoUnmount(afterEach);
let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  mocks.workspace = reactive({
    folderPath: "C:/p",
    navigation: 1,
    applied: 1,
    navigationToken() {
      return this.navigation;
    },
    appliedOpenToken() {
      return this.applied;
    },
  });
  localStorage.clear();
  pinia = createPinia();
  setActivePinia(pinia);
  i18n.global.locale.value = "en";
});
afterEach(() => {
  endFileDrag();
  vi.useRealTimers();
  disposePinia(pinia);
  localStorage.clear();
  i18n.global.locale.value = "en";
});
function drag(path: string, navigation = 1) {
  const dataTransfer = new DataTransfer();
  startFileDrag(Object.assign(new DragEvent("dragstart"), { dataTransfer }), {
    folder: "C:/p", paths: [path], navigation, applied: 1,
  });
  return { dataTransfer };
}
it("does not switch panels for external text when a local drag is pending", async () => {
  vi.useFakeTimers();
  const wrapper = mount(ToolWindowStripe, { global: { plugins: [i18n] } });
  const layout = useLayoutStore();
  layout.showLeftTab("file");
  drag("a");
  const dataTransfer = new DataTransfer();
  dataTransfer.setData("text/plain", "a");
  await wrapper.get('[data-tool="commit"]').trigger("dragover", { dataTransfer });
  await vi.advanceTimersByTimeAsync(500);
  expect(layout.activeLeftTab).toBe("file");
});

it("reveals Commit after hovering with a File drag and cancels early exits", async () => {
  vi.useFakeTimers();
  const wrapper = mount(ToolWindowStripe, { global: { plugins: [i18n] } });
  const layout = useLayoutStore();
  layout.showLeftTab("file");
  const gesture = drag("a");
  const commit = wrapper.get('[data-tool="commit"]');
  await commit.trigger("dragover", gesture);
  await commit.trigger("dragleave");
  await vi.advanceTimersByTimeAsync(500);
  expect(layout.activeLeftTab).toBe("file");
  await commit.trigger("dragover", gesture);
  await vi.advanceTimersByTimeAsync(450);
  expect(layout.activeLeftTab).toBe("commit");
});

it.each(["end", "replace", "navigation", "folder", "applied", "unmount"])(
  "does not reveal Commit from an old hover after %s",
  async (reason) => {
    vi.useFakeTimers();
    const wrapper = mount(ToolWindowStripe, { global: { plugins: [i18n] } });
    const layout = useLayoutStore();
    layout.showLeftTab("file");
    const gesture = drag("a");
    await wrapper.get('[data-tool="commit"]').trigger("dragover", gesture);
    await vi.advanceTimersByTimeAsync(300);
    if (reason === "end") endFileDrag();
    if (reason === "replace") drag("b");
    if (reason === "navigation") mocks.workspace.navigation++;
    if (reason === "folder") mocks.workspace.folderPath = "C:/other";
    if (reason === "applied") mocks.workspace.applied++;
    if (reason === "unmount") wrapper.unmount();
    await nextTick();
    await vi.advanceTimersByTimeAsync(200);
    expect(layout.activeLeftTab).toBe("file");
  },
);

it("starts a full new hover delay for a new drag after the old drag ends", async () => {
  vi.useFakeTimers();
  const wrapper = mount(ToolWindowStripe, { global: { plugins: [i18n] } });
  const layout = useLayoutStore();
  layout.showLeftTab("file");
  const commit = wrapper.get('[data-tool="commit"]');
  const gesture = drag("a");
  await commit.trigger("dragover", gesture);
  await vi.advanceTimersByTimeAsync(300);
  endFileDrag();
  await commit.trigger("dragover", drag("b"));
  await vi.advanceTimersByTimeAsync(449);
  expect(layout.activeLeftTab).toBe("file");
  await vi.advanceTimersByTimeAsync(1);
  expect(layout.activeLeftTab).toBe("commit");
});

it("rejects hovering a drag from a previous workspace generation", async () => {
  vi.useFakeTimers();
  const wrapper = mount(ToolWindowStripe, { global: { plugins: [i18n] } });
  const layout = useLayoutStore();
  layout.showLeftTab("file");
  const gesture = drag("a", 0);
  await wrapper.get('[data-tool="commit"]').trigger("dragover", gesture);
  await vi.advanceTimersByTimeAsync(500);
  expect(layout.activeLeftTab).toBe("file");
});

it("allows a fresh hover after the previous timer has already switched panels", async () => {
  vi.useFakeTimers();
  const wrapper = mount(ToolWindowStripe, { global: { plugins: [i18n] } });
  const layout = useLayoutStore();
  layout.showLeftTab("file");
  const commit = wrapper.get('[data-tool="commit"]');
  const gesture = drag("a");
  await commit.trigger("dragover", gesture);
  await vi.advanceTimersByTimeAsync(450);
  expect(layout.activeLeftTab).toBe("commit");
  endFileDrag();
  layout.showLeftTab("file");
  await commit.trigger("dragover", drag("b"));
  await vi.advanceTimersByTimeAsync(450);
  expect(layout.activeLeftTab).toBe("commit");
});

it("places File below Commit, switches tabs, and closes/reopens the selected File dock", async () => {
  const wrapper = mount(ToolWindowStripe, { global: { plugins: [i18n] } });
  const layout = useLayoutStore();
  const commit = wrapper.get('[data-tool="commit"]');
  const file = wrapper.get('[data-tool="file"]');
  expect(commit.attributes("aria-label")).toBe("Commit");
  expect(file.attributes("aria-label")).toBe("File");
  layout.leftSize = 37;
  await file!.trigger("click");
  expect(layout.activeLeftTab).toBe("file");
  expect(layout.leftOpen).toBe(true);
  expect(file!.attributes("aria-pressed")).toBe("true");
  expect(commit.attributes("aria-pressed")).toBe("false");
  await file!.trigger("click");
  expect(layout.leftOpen).toBe(false);
  await file!.trigger("click");
  expect(layout.leftOpen).toBe(true);
  await commit.trigger("click");
  expect(layout.activeLeftTab).toBe("commit");
  expect(layout.leftOpen).toBe(true);
  expect(layout.leftSize).toBe(37);
});

it("replaces floating Commit with File without overwriting the Commit mode preference", async () => {
  const wrapper = mount(ToolWindowStripe, { global: { plugins: [i18n] } });
  const layout = useLayoutStore();
  layout.commitTwMode = "float";
  layout.leftOpen = false;
  const commit = wrapper.get('[data-tool="commit"]');
  const file = wrapper.get('[data-tool="file"]');
  await file.trigger("click");
  expect(layout.activeLeftTab).toBe("file");
  expect(layout.leftOpen).toBe(true);
  expect(layout.commitTwMode).toBe("float");
  expect(commit.attributes("aria-pressed")).toBe("false");
  await commit.trigger("click");
  expect(layout.activeLeftTab).toBe("commit");
  expect(layout.leftOpen).toBe(false);
  expect(commit.attributes("aria-pressed")).toBe("true");
});

it("restores the selected File tab and its closed state, including a saved float preference", async () => {
  const layout = useLayoutStore();
  layout.commitTwMode = "float";
  layout.showLeftTab("file");
  layout.toggleLeftTab("file");
  await nextTick();
  disposePinia(pinia);
  pinia = createPinia();
  setActivePinia(pinia);
  const restored = useLayoutStore();
  expect(restored.activeLeftTab).toBe("file");
  expect(restored.leftOpen).toBe(false);
  expect(restored.commitTwMode).toBe("float");
});

it("localizes the File stripe in Chinese", async () => {
  i18n.global.locale.value = "zh-CN";
  const wrapper = mount(ToolWindowStripe, { global: { plugins: [i18n] } });
  expect(wrapper.get('[data-tool="file"]').attributes("aria-label")).toBe("文件");
});

it("opens a dock menu and moves a tool to the right side", async () => {
  const wrapper = mount(ToolWindowStripe, {
    attachTo: document.body,
    global: { plugins: [i18n] },
  });
  const commit = wrapper.get('[data-tool="commit"]');
  await commit.trigger("contextmenu", { clientX: 32, clientY: 48 });
  await nextTick();
  expect(document.body.querySelector('[role="menu"]')).not.toBeNull();
  const moveItem = document.body.querySelector<HTMLElement>(
    '[role="menuitem"][aria-haspopup="menu"]',
  );
  expect(moveItem).not.toBeNull();
  moveItem!.click();
  await nextTick();
  const destination = document.body.querySelector<HTMLElement>('[data-destination="rightTop"]');
  expect(destination).not.toBeNull();
  destination!.click();
  await nextTick();
  expect(useLayoutStore().toolDock.commit).toBe("rightTop");
  wrapper.unmount();
});


it("selects and reopens each independent VCS tool through its stripe entry", async () => {
  const left = mount(ToolWindowStripe, { global: { plugins: [i18n] } });
  const right = mount(ToolWindowStripe, { props: { side: "right" }, global: { plugins: [i18n] } });
  const layout = useLayoutStore();
  const log = left.get('[data-tool="git"]');
  const terminal = right.get('[data-tool="terminal"]');
  expect(log.attributes("aria-pressed")).toBe("true");
  await terminal.trigger("click");
  expect(layout.activeBottomTab).toBe("terminal");
  expect(log.attributes("aria-pressed")).toBe("false");
  expect(terminal.attributes("aria-pressed")).toBe("true");
  await terminal.trigger("click");
  expect(layout.bottomOpen).toBe(false);
  await log.trigger("click");
  expect(layout.activeBottomTab).toBe("log");
  expect(layout.bottomOpen).toBe(true);
});

it("keeps Console and Worktrees on the same movable Git stripe and restores the last Git tab", async () => {
  const left = mount(ToolWindowStripe, { global: { plugins: [i18n] } });
  const right = mount(ToolWindowStripe, { props: { side: "right" }, global: { plugins: [i18n] } });
  const layout = useLayoutStore();
  layout.activeBottomTab = "console";
  layout.moveTool("git", "rightTop");
  await left.vm.$nextTick();
  expect(left.find('[data-tool="git"]').exists()).toBe(false);
  const git = right.get('[data-tool="git"][data-dock="rightTop"]');
  expect(git.attributes("aria-pressed")).toBe("true");
  expect(right.find('[data-tool="console"]').exists()).toBe(false);
  layout.activeBottomTab = "worktrees";
  await git.trigger("click");
  expect(layout.bottomOpen).toBe(false);
  layout.showTool("terminal");
  await git.trigger("click");
  expect(layout.bottomOpen).toBe(true);
  expect(layout.activeBottomTab).toBe("worktrees");
  expect(layout.toolDock[layout.activeVcsTool]).toBe("rightTop");
  left.unmount();
  right.unmount();
});

it("delays dock hover, permits crossing the gutter and cancels on dismissal", async () => {
  vi.useFakeTimers();
  const wrapper = mount(ToolWindowStripe, { attachTo: document.body, global: { plugins: [i18n] } });
  await wrapper.get('[data-tool="commit"]').trigger("contextmenu");
  const trigger = document.querySelector<HTMLElement>('[role="menuitem"][aria-haspopup="menu"]')!;
  trigger.dispatchEvent(new Event("pointerenter"));
  await vi.advanceTimersByTimeAsync(119);
  expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  const submenu = document.querySelectorAll('[role="menu"]')[1]!;
  expect(submenu).toBeTruthy();
  trigger.dispatchEvent(new Event("pointerleave"));
  await vi.advanceTimersByTimeAsync(100);
  submenu.dispatchEvent(new Event("pointerenter"));
  await vi.advanceTimersByTimeAsync(300);
  expect(submenu.isConnected).toBe(true);
  submenu.dispatchEvent(new Event("pointerleave"));
  await vi.advanceTimersByTimeAsync(200);
  expect(submenu.isConnected).toBe(false);
  trigger.dispatchEvent(new Event("pointerenter"));
  window.dispatchEvent(new Event("blur"));
  await vi.advanceTimersByTimeAsync(300);
  expect(document.querySelectorAll('[role="menu"]')).toHaveLength(0);
});
