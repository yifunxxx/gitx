<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { Pane, Splitpanes } from "splitpanes";
import WorkspacePanels from "@/components/layout/WorkspacePanels.vue";
import "splitpanes/dist/splitpanes.css";
import TitleBar from "@/components/layout/TitleBar.vue";
import MacWindowTitleBar from "@/components/layout/MacWindowTitleBar.vue";
import RepositoryNav from "@/components/layout/RepositoryNav.vue";
import ToolWindowStripe from "@/components/layout/ToolWindowStripe.vue";
import CommitToolWindow from "@/components/layout/CommitToolWindow.vue";
import FileToolWindow from "@/components/layout/FileToolWindow.vue";
import EditorTabs from "@/components/layout/EditorTabs.vue";
import NotificationsToolWindow from "@/components/layout/NotificationsToolWindow.vue";
import GitToolWindow from "@/components/layout/GitToolWindow.vue";
import StatusBar from "@/components/layout/StatusBar.vue";
import JobsPopup from "@/components/layout/JobsPopup.vue";
import FindActionPalette from "@/components/layout/FindActionPalette.vue";
import VcsOperationsPopup from "@/components/layout/VcsOperationsPopup.vue";
import CustomContextMenuHost from "@/components/layout/CustomContextMenuHost.vue";
import ToastHost from "@/components/common/ToastHost.vue";
import DialogHost from "@/components/common/DialogHost.vue";
import BranchesPopup from "@/features/branches/BranchesPopup.vue";
import { TooltipProvider } from "@/components/ui/tooltip";
import { defaultToolDock, dockSide, vcsToolForTab } from "@/stores/toolDock";
import { useLayoutStore } from "@/stores/layoutStore";
import { useFileTreeStore } from "@/stores/fileTreeStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useUpdateStore } from "@/stores/updateStore";
import { useConsoleStore } from "@/stores/consoleStore";
import {
  allowsShortcutInEditor,
  findActionIdByEvent,
  isShortcutEvent,
  matchShortcut,
  runAction,
  setKeymapOverridesProvider,
} from "@/actions";
import { formatErrorMessage, formatGitDetectError } from "@/lib/errors";
import { toast } from "@/composables/useToast";
import { i18n } from "@/i18n";

import { useAppEvents } from "@/composables/useAppEvents";
import { useRepositoryRefresh } from "@/composables/useRepositoryRefresh";
import { useAutoFetch } from "@/composables/useAutoFetch";
import { useWindowTitle } from "@/composables/useWindowTitle";
import { openStartupTarget } from "@/composables/openStartupTarget";
import { restoreSessionWorkspaces } from "@/composables/restoreSessionWorkspaces";
import { getBackend } from "@/lib/backend";
import type { StartupOpenTarget } from "@/lib/backend";
import { isTerminalToggle } from "@/features/terminal/terminalShortcut";
import { installLongTaskLogging } from "@/lib/longTaskLog";
import { isTauri } from "@/lib/utils";

useRepositoryRefresh(() => useFileTreeStore().refreshExpanded());
useWindowTitle();
const stopLongTaskLog = installLongTaskLogging();
const layout = useLayoutStore();
const branchPopup = ref<InstanceType<typeof BranchesPopup>>();
const historyDock = ref<HTMLElement>();
const noticesDock = ref<HTMLElement>();
const workspace = useWorkspaceStore();
const repo = computed(() => layout.repositoryMode);
const welcome = computed(() => !layout.classic && !workspace.folderPath && !workspace.isRepo);
const historyVisible = computed(() => repo.value && layout.repositoryPage === "history");
const panelOpen = computed(() => layout.bottomOpen && (!welcome.value || layout.activeBottomTab !== "log") && (!repo.value || layout.activeBottomTab !== "log"));
const floating = computed(() => !repo.value && !welcome.value && layout.commitTwMode === "float");
const primaryVisible = computed(
  () => !welcome.value && layout.leftOpen && (layout.activeLeftTab === "file" || !floating.value),
);
const primarySide = computed(() => repo.value ? "left" : dockSide(layout.toolDock?.[layout.activeLeftTab] ?? "leftTop"));
const vcsTool = computed(() => vcsToolForTab(layout.activeBottomTab));
const vcsDockSlot = computed(() => repo.value ? "bottomLeft" : layout.toolDock?.[vcsTool.value] ?? defaultToolDock[vcsTool.value]);
const vcsSide = computed(() => dockSide(vcsDockSlot.value));
const notificationSlot = computed(() => layout.toolDock?.notifications ?? defaultToolDock.notifications);
const notificationSide = computed(() => dockSide(notificationSlot.value));
const sideVisible = (side: "left" | "right" | "bottom") =>
  (primaryVisible.value && primarySide.value === side) ||
  (panelOpen.value && vcsSide.value === side) ||
  (!repo.value && layout.notificationsOpen && notificationSide.value === side);
const leftDockVisible = computed(() => sideVisible("left"));
const rightDockVisible = computed(() => sideVisible("right"));
const leftDock = ref<HTMLElement | null>(null);
const rightDock = ref<HTMLElement | null>(null);
const bottomDock = ref<HTMLElement | null>(null);
const docks = { left: leftDock, right: rightDock, bottom: bottomDock };
const primaryTarget = computed(() => docks[primarySide.value].value);
const notificationTarget = computed(() => repo.value ? noticesDock.value : docks[notificationSide.value].value);
const vcsTarget = computed(() => docks[vcsSide.value].value);
function editorResized(payload: { event?: Event; panes: { size: number }[] }) {
  if (!payload.event) return;
  if (leftDockVisible.value && payload.panes[0])
    layout.leftSize = Math.min(50, Math.max(16, payload.panes[0].size));
  if (rightDockVisible.value && payload.panes[2])
    layout.rightSize = Math.min(50, Math.max(16, payload.panes[2].size));
}
watch(
  () => workspace.isRepo && !layout.classic,
  (enabled) => {
    if (!!enabled !== !!layout.repositoryMode) layout.switchWorkspace(!!enabled);
  },
  { immediate: true, flush: "sync" },
);
const settings = useSettingsStore();
const updates = useUpdateStore();
const consoleStore = useConsoleStore();
useAppEvents();
useAutoFetch();

const releaseKeymap = setKeymapOverridesProvider(() => settings.settings?.keymapOverrides);

let disposed = false;
const startupUnlisteners: Array<() => void> = [];
const translate = (key: string) => String(i18n.global.t(key));

async function applyStartupTarget(target: StartupOpenTarget | null | undefined) {
  if (disposed || !target?.path) return;
  try {
    await openStartupTarget(target, translate);
  } catch (err) {
    if (!disposed) {
      toast({ title: formatErrorMessage(err) });
    }
  }
}

function onKeydown(e: KeyboardEvent) {
  if (!isShortcutEvent(e)) return;
  // Don't steal keys while typing in inputs / dialogs (except Find Action).
  const target = e.target as HTMLElement | null;
  const tag = target?.tagName?.toLowerCase();
  if (isTerminalToggle(e) && e.ctrlKey !== e.metaKey && !target?.closest("[role='dialog']")) {
    e.preventDefault();
    layout.bottomOpen = !(layout.bottomOpen && layout.activeBottomTab === "terminal");
    layout.activeBottomTab = "terminal";
    if (!layout.bottomOpen) layout.bottomMaximized = false;
    return;
  }
  const editing =
    tag === "input" ||
    tag === "textarea" ||
    target?.isContentEditable ||
    target?.closest(".cm-editor") ||
    target?.closest("[role='dialog']");

  if (matchShortcut(e, "ctrl+shift+a") || matchShortcut(e, "meta+shift+a")) {
    e.preventDefault();
    layout.findActionOpen = true;
    return;
  }
  const id = findActionIdByEvent(e);
  // Settings and Save must reach CodeMirror / contentEditable hosts (Ctrl/Cmd+S).
  const commitShortcut =
    (id === "CheckinProject" || id === "Git.Commit.And.Push") &&
    !!target?.closest("[data-gitx-commit-message]");
  const toolWindowAction =
    commitShortcut ||
    (allowsShortcutInEditor(id) && (!id?.startsWith("Editor.") || !!target?.closest(".cm-editor")));
  if (
    editing &&
    id !== "Settings" &&
    id !== "File.Save" &&
    !(toolWindowAction && !target?.closest("[role='dialog']"))
  )
    return;
  if (!id) return;
  e.preventDefault();
  void runAction(id, {
    repoIds: workspace.toplevel ? [workspace.toplevel] : [],
    selection: {},
    source: "shortcut",
    place: "global",
    folderPath: workspace.folderPath,
  });
}

onMounted(async () => {
  window.addEventListener("keydown", onKeydown);
  // Schedule update auto-check immediately — do not wait on settings/Git detect,
  // which can hang or throw and previously prevented startAutoChecks entirely.
  updates.startAutoChecks();
  try {
    await settings.load();
  } catch (err) {
    if (!disposed) {
      consoleStore.append("stderr", formatErrorMessage(err));
    }
  }
  if (disposed) return;
  // Git detection depends on settings, not on the recent-project menu.
  void workspace.loadRecent();
  try {
    await workspace.detectGit();
    if (disposed) return;
    consoleStore.append("cmd", `# git detected: ${workspace.gitPath}`);
    consoleStore.append("stdout", workspace.gitVersion ?? "");
  } catch (err) {
    if (disposed) return;
    const msg = formatGitDetectError(err, i18n.global.t("git.detectHint"));
    consoleStore.append("stderr", msg);
    toast({
      title: i18n.global.t("git.detectFail"),
      description: msg,
      tone: "error",
      persistent: true,
      action: {
        label: i18n.global.t("git.openSettings"),
        onClick: () => {
          void runAction("Settings", {
            repoIds: [],
            selection: {},
            source: "popup",
            place: "GitDetect",
          });
        },
      },
    });
  }
  if (disposed || !isTauri()) return;
  // Cold start: `--open` / bare drag-drop argv. Second instances emit the same event.
  try {
    const { listen } = await import("@tauri-apps/api/event");
    if (disposed) return;
    startupUnlisteners.push(
      await listen<StartupOpenTarget>("startup-open-path", (event) => {
        void applyStartupTarget(event.payload);
      }),
    );
  } catch (err) {
    if (!disposed) {
      consoleStore.append("stderr", formatErrorMessage(err));
    }
  }
  if (disposed) return;
  try {
    const startup = await getBackend().appStartupOpenPath();
    if (disposed || workspace.folderPath) return;
    if (startup?.path) {
      await applyStartupTarget(startup);
      return;
    }
    // Cold start with no argv target: reopen every project from last quit.
    await restoreSessionWorkspaces(translate);
  } catch (err) {
    if (!disposed) {
      toast({ title: formatErrorMessage(err) });
    }
  }
});

onUnmounted(() => {
  disposed = true;
  startupUnlisteners.splice(0).forEach((stop) => stop());
  updates.stopAutoChecks();
  stopLongTaskLog();
  releaseKeymap();
  window.removeEventListener("keydown", onKeydown);
});
</script>

<template>
  <TooltipProvider :delay-duration="350" :skip-delay-duration="200">
    <div :class="{ 'repo-frame': repo }" class="workbench-frame flex h-full min-h-0 flex-col overflow-hidden">
      <MacWindowTitleBar />
      <TitleBar @new-branch="branchPopup?.onNewBranch()" />
      <div class="relative flex min-h-0 flex-1">
        <RepositoryNav v-if="repo" />
        <ToolWindowStripe v-else-if="!welcome" />
        <div class="workbench-islands min-h-0 min-w-0 flex-1">
          <WorkspacePanels
            :bottom-visible="sideVisible('bottom')"
            :can-maximize="panelOpen && vcsSide === 'bottom'"
          >
            <template #editor>
              <div v-show="historyVisible" ref="historyDock" class="workbench-island h-full min-h-0" />
              <Splitpanes
                v-show="!historyVisible"
                class="editor-panels h-full"
                :class="{
                  'editor-no-left': !leftDockVisible,
                  'editor-no-right': !rightDockVisible,
                }"
                :maximize-panes="false"
                @resized="editorResized"
              >
                <Pane
                  :size="leftDockVisible ? layout.leftSize : 0"
                  :min-size="leftDockVisible ? 16 : 0"
                  :max-size="leftDockVisible ? 50 : 0"
                  :aria-hidden="!leftDockVisible || undefined"
                  :inert="!leftDockVisible || undefined"
                >
                  <div ref="leftDock" class="workbench-dock flex h-full min-h-0 flex-col" />
                </Pane>
                <Pane
                  :size="
                    100 -
                    (leftDockVisible ? layout.leftSize : 0) -
                    (rightDockVisible ? layout.rightSize : 0)
                  "
                  :min-size="20"
                >
                  <div class="workbench-island h-full min-h-0"><EditorTabs /></div>
                </Pane>
                <Pane
                  :size="rightDockVisible ? layout.rightSize : 0"
                  :min-size="rightDockVisible ? 16 : 0"
                  :max-size="rightDockVisible ? 50 : 0"
                  :aria-hidden="!rightDockVisible || undefined"
                  :inert="!rightDockVisible || undefined"
                >
                  <div ref="rightDock" data-workbench-dock="right" class="workbench-dock flex h-full min-h-0 flex-col" />
                </Pane>
              </Splitpanes>
              <Teleport :to="primaryTarget ?? 'body'" :disabled="!primaryTarget">
                <div
                  v-show="primaryVisible"
                  class="workbench-island min-h-0 min-w-0 flex-1"
                  :class="{
                    'order-last': ['leftBottom', 'rightBottom', 'bottomRight'].includes(
                      layout.toolDock[layout.activeLeftTab],
                    ),
                  }"
                >
                  <CommitToolWindow
                    v-if="!floating"
                    v-show="layout.activeLeftTab === 'commit'"
                  />
                  <FileToolWindow v-show="layout.activeLeftTab === 'file'" />
                </div>
              </Teleport>
              <Teleport v-if="layout.notificationsOpen" :to="notificationTarget ?? 'body'" :disabled="!notificationTarget">
                <div class="workbench-island min-h-0 min-w-0 flex-1"
                  :class="{ 'order-last': ['leftBottom', 'rightBottom', 'bottomRight'].includes(notificationSlot) }">
                  <NotificationsToolWindow />
                </div>
              </Teleport>
              <Teleport :to="vcsTarget ?? 'body'" :disabled="!vcsTarget">
                <div
                  v-show="panelOpen"
                  class="workbench-island min-h-0 min-w-0 flex-1"
                  :class="{
                    'order-last': ['leftBottom', 'rightBottom', 'bottomRight'].includes(
                      vcsDockSlot,
                    ),
                  }"
                >
                  <GitToolWindow :dock-slot="vcsDockSlot" :history-dock="repo ? historyDock : undefined" />
                </div>
              </Teleport>
            </template>
            <template #git
              ><div ref="bottomDock" data-workbench-dock="bottom" class="workbench-dock flex h-full min-h-0"
            /></template>
          </WorkspacePanels>
        </div>
        <aside v-if="repo" v-show="layout.notificationsOpen" ref="noticesDock"
          class="flex w-[min(25vw,320px)] min-w-56 flex-col border-l" />
        <ToolWindowStripe v-else-if="!welcome" side="right" />
      </div>
      <!-- Float mode: in-app panel only — never a second OS / Webview window. -->
      <div
        v-if="floating"
        v-show="layout.activeLeftTab === 'commit' && !layout.floatingCommitClosed"
        class="pointer-events-none fixed inset-x-12 bottom-12 top-14 z-40 flex"
        :class="{ 'justify-end': dockSide(layout.toolDock.commit) === 'right' }"
      >
        <div
          class="pointer-events-auto flex h-full w-[min(420px,42vw)] min-w-[280px] flex-col overflow-hidden rounded-md border bg-sidebar shadow-lg ring-1 ring-foreground/10"
        >
          <CommitToolWindow />
        </div>
      </div>
      <StatusBar />
      <JobsPopup />
      <FindActionPalette />
      <VcsOperationsPopup />
      <CustomContextMenuHost />
      <ToastHost />
      <DialogHost />
      <BranchesPopup ref="branchPopup" />
    </div>
  </TooltipProvider>
</template>

<style>
.editor-no-left > .splitpanes__splitter:nth-child(2),
.editor-no-right > .splitpanes__splitter:nth-last-child(2) {
  display: none;
}
.workbench-frame {
  --workbench-gap: 6px;
  --workbench-radius: 10px;
  background: rgb(var(--dbx-chrome));
}
.workbench-frame.repo-frame {
  --workbench-gap: 4px;
  --workbench-radius: 0;
}
.repo-frame .workbench-islands { border-block: 1px solid rgb(var(--border)); }
.repo-frame :is(.workspace-panels, .editor-panels) > .splitpanes__splitter {
  background-image: linear-gradient(var(--divider-color), var(--divider-color)) !important;
}
.workbench-island {
  border-radius: var(--workbench-radius);
  background: rgb(var(--dbx-content));
  overflow: hidden;
}
.workbench-dock {
  gap: var(--workbench-gap);
  background: transparent;
}
.workbench-island > :is(.bg-sidebar, .bg-dbx-content) {
  background: rgb(var(--dbx-content));
}
/* Top-level islands have an empty resize gutter; nested panes have one
   hairline, not Splitpanes' default light background and double grips. */
.workbench-frame .splitpanes > .splitpanes__splitter {
  --divider-color: rgb(var(--border));
  flex: 0 0 var(--workbench-gap);
  position: relative;
  background-color: transparent;
  background-repeat: no-repeat;
  background-position: center;
  background-image: linear-gradient(var(--divider-color), var(--divider-color));
}
.workbench-frame .splitpanes--vertical > .splitpanes__splitter {
  background-size: 1px 100%;
}
.workbench-frame .splitpanes--horizontal > .splitpanes__splitter {
  background-size: 100% 1px;
}
.workbench-frame .splitpanes > .splitpanes__splitter:is(:hover, :active) {
  --divider-color: rgb(var(--muted-foreground) / 0.6);
}
.workbench-frame :is(.workspace-panels, .editor-panels) > .splitpanes__splitter {
  background-image: none;
}
.workbench-frame .splitpanes > .splitpanes__splitter:focus-visible {
  outline: 2px solid rgb(var(--ring));
  outline-offset: -2px;
}
.editor-panels > .splitpanes__pane {
  transition: none;
}
</style>
