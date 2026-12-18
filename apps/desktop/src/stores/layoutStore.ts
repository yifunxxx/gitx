import { defineStore } from "pinia";
import { computed, ref, watch } from "vue";
import type { CommitTwMode } from "@/lib/backend";
import { getBackend } from "@/lib/backend";
import {
  defaultToolDock,
  dockSide,
  isDockSlot,
  isGitTab,
  isVcsTool,
  tabForVcsTool,
  vcsToolForTab,
  type DockSlot,
  type GitTab,
  type ToolWindowId,
  type VcsToolTab,
} from "./toolDock";

const KEY = "gitx.layout.v1";

export const useLayoutStore = defineStore("layout", () => {
  const leftOpen = ref(true);
  const activeLeftTab = ref<"commit" | "file">("commit");
  const bottomOpen = ref(true);
  const notificationsOpen = ref(false);
  const bottomMaximized = ref(false);
  const leftSize = ref(28);
  const bottomSize = ref(32);
  const rightSize = ref(28);
  const toolDock = ref({ ...defaultToolDock });
  const hiddenTools = ref<ToolWindowId[]>([]);
  const showToolNames = ref(false);
  const floatingCommitClosed = ref(false);
  const activeBottomTab = ref<VcsToolTab>("log");
  const lastGitTab = ref<GitTab>("log");
  watch(activeBottomTab, (tab) => {
    if (isGitTab(tab)) lastGitTab.value = tab;
  }, { flush: "sync" });
  const activeVcsTool = computed(() => vcsToolForTab(activeBottomTab.value));
  watch(
    () => dockSide(toolDock.value[activeVcsTool.value]),
    (side) => {
      if (side !== "bottom") bottomMaximized.value = false;
    },
    { flush: "sync" },
  );

  function moveTool(id: ToolWindowId, slot: DockSlot) {
    toolDock.value = { ...toolDock.value, [id]: slot };
  }

  function hideTool(id: ToolWindowId) {
    if (!hiddenTools.value.includes(id)) hiddenTools.value = [...hiddenTools.value, id];
    if (id === "notifications") notificationsOpen.value = false;
    else if (isVcsTool(id)) {
      if (activeVcsTool.value === id) bottomOpen.value = false;
    } else if (activeLeftTab.value === id) {
      leftOpen.value = false;
      if (id === "commit") floatingCommitClosed.value = true;
    }
  }

  function showTool(id: ToolWindowId) {
    hiddenTools.value = hiddenTools.value.filter((tool) => tool !== id);
    if (id === "notifications") notificationsOpen.value = true;
    else if (isVcsTool(id)) {
      activeBottomTab.value = id === "git" ? lastGitTab.value : tabForVcsTool(id);
      bottomOpen.value = true;
    } else showLeftTab(id);
  }

  function resetToolDock() {
    toolDock.value = { ...defaultToolDock };
    hiddenTools.value = [];
    showToolNames.value = false;
  }
  const activeEditorKind = ref<
    "welcome" | "diff" | "history" | "compare" | "repoAtRev" | "blame" | "merge" | "file"
  >("welcome");
  const findActionOpen = ref(false);
  const globalSearchOpen = ref(false);
  const vcsPopupOpen = ref(false);
  /** Commit TW presentation (#69). */
  const commitTwMode = ref<CommitTwMode>("docked");
  const commitControlsHidden = ref(false);
  const commitContent = ref<"changes" | "stash" | "shelf" | "combined">("changes");

  function showSavedChanges(kind: "stash" | "shelf", combined: boolean) {
    commitContent.value = combined ? "combined" : kind;
    showTool("commit");
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const data = JSON.parse(raw) as Record<string, unknown>;
      if (typeof data.leftOpen === "boolean") leftOpen.value = data.leftOpen;
      if (data.activeLeftTab === "commit" || data.activeLeftTab === "file") {
        activeLeftTab.value = data.activeLeftTab;
      }
      if (typeof data.bottomOpen === "boolean") bottomOpen.value = data.bottomOpen;
      if (typeof data.leftSize === "number") leftSize.value = data.leftSize;
      if (typeof data.rightSize === "number" && data.rightSize >= 16 && data.rightSize <= 50)
        rightSize.value = data.rightSize;
      if (typeof data.showToolNames === "boolean") showToolNames.value = data.showToolNames;
      if (typeof data.floatingCommitClosed === "boolean")
        floatingCommitClosed.value = data.floatingCommitClosed;
      const placements = data.toolDock as Partial<Record<ToolWindowId, unknown>> | undefined;
      for (const id of Object.keys(defaultToolDock) as ToolWindowId[]) {
        const slot = placements?.[id];
        if (isDockSlot(slot)) toolDock.value[id] = slot;
      }
      if (Array.isArray(data.hiddenTools)) {
        hiddenTools.value = (Object.keys(defaultToolDock) as ToolWindowId[]).filter((id) =>
          (data.hiddenTools as unknown[]).includes(id),
        );
      }
      if (typeof data.bottomSize === "number") bottomSize.value = data.bottomSize;
      if (
        data.commitTwMode === "docked" ||
        data.commitTwMode === "window" ||
        data.commitTwMode === "float"
      ) {
        commitTwMode.value = data.commitTwMode;
      }
      if (typeof data.commitControlsHidden === "boolean") {
        commitControlsHidden.value = data.commitControlsHidden;
      }
    } catch {
      /* ignore */
    }
  }

  function persist() {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        leftOpen: leftOpen.value,
        activeLeftTab: activeLeftTab.value,
        bottomOpen: bottomOpen.value,
        leftSize: leftSize.value,
        bottomSize: bottomSize.value,
        rightSize: rightSize.value,
        toolDock: toolDock.value,
        hiddenTools: hiddenTools.value,
        showToolNames: showToolNames.value,
        floatingCommitClosed: floatingCommitClosed.value,
        commitTwMode: commitTwMode.value,
        commitControlsHidden: commitControlsHidden.value,
      }),
    );
  }

  load();
  // Keep dock visibility consistent with Commit TW presentation after restore.
  if (activeLeftTab.value === "commit" && commitTwMode.value === "float") {
    leftOpen.value = false;
  }
  watch(
    [
      leftOpen,
      activeLeftTab,
      bottomOpen,
      leftSize,
      bottomSize,
      rightSize,
      commitTwMode,
      commitControlsHidden,
      toolDock,
      hiddenTools,
      showToolNames,
      floatingCommitClosed,
    ],
    persist,
  );

  function showLeftTab(tab: "commit" | "file") {
    activeLeftTab.value = tab;
    if (tab === "commit") floatingCommitClosed.value = false;
    leftOpen.value = tab === "file" || commitTwMode.value !== "float";
  }

  function toggleLeftTab(tab: "commit" | "file") {
    if (tab === "commit" && commitTwMode.value === "float" && activeLeftTab.value === tab) {
      floatingCommitClosed.value = !floatingCommitClosed.value;
    } else if (activeLeftTab.value === tab && leftOpen.value) leftOpen.value = false;
    else showLeftTab(tab);
  }

  async function setCommitTwMode(mode: CommitTwMode) {
    const prev = commitTwMode.value;
    activeLeftTab.value = "commit";
    floatingCommitClosed.value = false;
    commitTwMode.value = mode;
    // IDEA-like single OS window: modes are in-app only (never spawn WebviewWindow).
    if (mode === "docked") {
      leftOpen.value = true;
      if (leftSize.value > 40) leftSize.value = 28;
    } else if (mode === "window") {
      // "Window" = undocked-style wide dock inside the main frame (no OS window).
      leftOpen.value = true;
      if (leftSize.value < 36) leftSize.value = 42;
    } else if (mode === "float") {
      // Float = in-app floating panel; hide the docked left slot.
      leftOpen.value = false;
    }
    try {
      await getBackend().uiSyncBroadcast({
        channel: "commitTw.mode",
        data: { mode, previous: prev },
      });
    } catch {
      /* web */
    }
  }

  function toggleCommitControls() {
    commitControlsHidden.value = !commitControlsHidden.value;
  }

  return {
    leftOpen,
    activeLeftTab,
    bottomOpen,
    notificationsOpen,
    bottomMaximized,
    leftSize,
    bottomSize,
    rightSize,
    toolDock,
    hiddenTools,
    showToolNames,
    floatingCommitClosed,
    moveTool,
    hideTool,
    showTool,
    resetToolDock,
    activeBottomTab,
    activeVcsTool,
    activeEditorKind,
    findActionOpen,
    globalSearchOpen,
    vcsPopupOpen,
    commitTwMode,
    commitControlsHidden,
    commitContent,
    showSavedChanges,
    setCommitTwMode,
    showLeftTab,
    toggleLeftTab,
    toggleCommitControls,
  };
});
