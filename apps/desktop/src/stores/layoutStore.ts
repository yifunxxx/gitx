import { defineStore } from "pinia";
import { computed, ref, watch, type Ref } from "vue";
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
  // Keep the saved classic dock independent of repository navigation.
  const classic = ref(false);
  const repositoryMode = ref(false);
  const repositoryPage = ref<"history" | "commit" | "file" | "review">("history");
  const navWidth = ref(0);
  function perLayout<T>(initial: T, repositoryDefault = initial) {
    const saved = ref(initial) as Ref<T>;
    const repo = ref(repositoryDefault) as Ref<T>;
    const selected = () => repositoryMode.value ? repo : saved;
    return [saved, computed({ get: () => selected().value, set: (value: T) => { selected().value = value; } })] as const;
  }
  const [classicLeftOpen, leftOpen] = perLayout(true);
  const [classicActiveLeftTab, activeLeftTab] = perLayout<"commit" | "file">("commit");
  const [classicBottomOpen, bottomOpen] = perLayout(true);
  const notificationsOpen = ref(false);
  const bottomMaximized = ref(false);
  const [classicLeftSize, leftSize] = perLayout(28, 32);
  const [classicBottomSize, bottomSize] = perLayout(32);
  const [classicRightSize, rightSize] = perLayout(28);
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
    if (repositoryMode.value && id === "git") return showHistory();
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
  const editorKind = ref<
    "welcome" | "diff" | "history" | "compare" | "repoAtRev" | "blame" | "merge" | "file"
  >("welcome");
  // Reopening the same file must reveal its tab even when the ID is unchanged.
  const editorActivation = ref(0);
  // Even re-opening an already active tab must leave the graph.
  const activeEditorKind = computed({
    get: () => repositoryMode.value && repositoryPage.value === "history" ? "welcome" as const : editorKind.value,
    set(kind: typeof editorKind.value) {
      ++editorActivation.value;
      editorKind.value = kind;
      if (!repositoryMode.value) return;
      if (kind === "welcome" && repositoryPage.value === "review") showHistory();
      else if (kind !== "welcome" && repositoryPage.value === "history") repositoryPage.value = "review";
    },
  });
  function showHistory() {
    repositoryPage.value = "history";
    leftOpen.value = false;
    bottomMaximized.value = false;
  }
  function switchWorkspace(enabled: boolean) {
    repositoryMode.value = enabled;
    bottomMaximized.value = false;
    notificationsOpen.value = false;
    activeBottomTab.value = "log";
    if (enabled) showHistory();
  }
  function togglePanel(tab: Exclude<VcsToolTab, "log">) {
    bottomOpen.value = !(bottomOpen.value && activeBottomTab.value === tab);
    activeBottomTab.value = tab;
    if (!bottomOpen.value) bottomMaximized.value = false;
  }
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
      classic.value = data.classic === true;
      if (typeof data.navWidth === "number" && data.navWidth >= 154 && data.navWidth <= 460)
        navWidth.value = data.navWidth;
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
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify({
          classic: classic.value,
          navWidth: navWidth.value,
          leftOpen: classicLeftOpen.value,
          activeLeftTab: classicActiveLeftTab.value,
          bottomOpen: classicBottomOpen.value,
          leftSize: classicLeftSize.value,
          bottomSize: classicBottomSize.value,
          rightSize: classicRightSize.value,
          toolDock: toolDock.value,
          hiddenTools: hiddenTools.value,
          showToolNames: showToolNames.value,
          floatingCommitClosed: floatingCommitClosed.value,
          commitTwMode: commitTwMode.value,
          commitControlsHidden: commitControlsHidden.value,
        }),
      );
    } catch {
      // Keep the live layout usable when storage is blocked or full.
    }
  }

  load();
  // Keep dock visibility consistent with Commit TW presentation after restore.
  if (activeLeftTab.value === "commit" && commitTwMode.value === "float") {
    leftOpen.value = false;
  }
  watch(
    [
      classic,
      navWidth,
      classicLeftOpen,
      classicActiveLeftTab,
      classicBottomOpen,
      classicLeftSize,
      classicBottomSize,
      classicRightSize,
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
    if (repositoryMode.value) {
      repositoryPage.value = tab;
      activeLeftTab.value = tab;
      bottomMaximized.value = false;
      leftOpen.value = true;
      return;
    }
    activeLeftTab.value = tab;
    if (tab === "commit") floatingCommitClosed.value = false;
    leftOpen.value = tab === "file" || commitTwMode.value !== "float";
  }

  function toggleLeftTab(tab: "commit" | "file") {
    if (repositoryMode.value) {
      if (repositoryPage.value === tab) showHistory();
      else showLeftTab(tab);
      return;
    }
    if (tab === "commit" && commitTwMode.value === "float" && activeLeftTab.value === tab) {
      floatingCommitClosed.value = !floatingCommitClosed.value;
    } else if (activeLeftTab.value === tab && leftOpen.value) leftOpen.value = false;
    else showLeftTab(tab);
  }

  async function setCommitTwMode(mode: CommitTwMode) {
    const prev = commitTwMode.value;
    classicActiveLeftTab.value = "commit";
    floatingCommitClosed.value = false;
    classicLeftOpen.value = mode !== "float";
    if (mode === "window" && classicLeftSize.value < 36) classicLeftSize.value = 42;
    if (mode === "docked" && classicLeftSize.value > 40) classicLeftSize.value = 28;
    commitTwMode.value = mode;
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
    classic, repositoryMode, repositoryPage, switchWorkspace, showHistory, togglePanel, navWidth,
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
    editorActivation,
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
