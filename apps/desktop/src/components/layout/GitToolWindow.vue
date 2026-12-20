<script setup lang="ts">
import { defineAsyncComponent, nextTick, ref, watch } from "vue";
import { Maximize2, Minimize2, X } from "@lucide/vue";
import { useLayoutStore } from "@/stores/layoutStore";
import { useConsoleStore } from "@/stores/consoleStore";
import { useI18n } from "vue-i18n";
import { gitTabs, type DockSlot, type GitTab } from "@/stores/toolDock";
import LogView from "@/features/log/LogView.vue";
import UpdateInfoView from "@/features/sync/UpdateInfoView.vue";
import WorktreesView from "@/features/worktrees/WorktreesView.vue";
import ConsoleView from "./ConsoleView.vue";
const TerminalView = defineAsyncComponent(() => import("@/features/terminal/TerminalView.vue"));

defineProps<{ dockSlot: DockSlot; historyDock?: HTMLElement }>();
const layout = useLayoutStore();
const consoleStore = useConsoleStore();
const { t } = useI18n();

const terminalOpened = ref(false);
const logOpened = ref(layout.activeBottomTab === "log");
const tablist = ref<HTMLElement>();
function onTabKey(event: KeyboardEvent, tab: GitTab) {
  const index = gitTabs.indexOf(tab);
  const offset = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
  const next = offset ? gitTabs[(index + offset + gitTabs.length) % gitTabs.length]
    : event.key === "Home" ? gitTabs[0] : event.key === "End" ? gitTabs[gitTabs.length - 1] : undefined;
  if (!next) return;
  event.preventDefault();
  layout.activeBottomTab = next;
  void nextTick(() => tablist.value?.querySelector<HTMLElement>(`#git-tab-${next}`)?.focus());
}
watch(
  () => layout.activeBottomTab,
  (tab) => {
    if (tab === "terminal") terminalOpened.value = true;
    if (tab === "log") logOpened.value = true;
  },
  { immediate: true },
);
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-sidebar">
    <div class="flex h-8 shrink-0 items-center gap-1 px-2" data-vcs-tool-header>
      <div v-if="!layout.repositoryMode && layout.activeVcsTool === 'git'" ref="tablist" role="tablist"
        :aria-label="t('toolWindows.git')" class="git-tabs">
        <button v-for="tab in gitTabs" :id="`git-tab-${tab}`" :key="tab" role="tab" type="button"
          :aria-selected="layout.activeBottomTab === tab" :aria-controls="`git-panel-${tab}`"
          :tabindex="layout.activeBottomTab === tab ? 0 : -1"
          @click="layout.activeBottomTab = tab" @keydown="onTabKey($event, tab)">
          {{ t(`toolTabs.${tab}`) }}
        </button>
      </div>
      <span v-else class="truncate text-xs font-medium">{{ layout.activeVcsTool === "git" ? t(`toolTabs.${layout.activeBottomTab}`) : t(`toolWindows.${layout.activeVcsTool}`) }}</span>
      <div class="flex-1" />
      <button
        v-if="dockSlot.startsWith('bottom')"
        type="button"
        class="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
        :title="t(layout.bottomMaximized ? 'log.restorePanel' : 'log.maximizePanel')"
        :aria-label="t(layout.bottomMaximized ? 'log.restorePanel' : 'log.maximizePanel')"
        @click="layout.bottomMaximized = !layout.bottomMaximized"
      >
        <Minimize2 v-if="layout.bottomMaximized" class="h-3.5 w-3.5" />
        <Maximize2 v-else class="h-3.5 w-3.5" />
      </button>
      <button
        v-if="layout.activeBottomTab === 'console'"
        type="button"
        class="px-2 text-[11px] text-muted-foreground hover:text-foreground"
        @click="consoleStore.clear()"
      >
        {{ t("log.clear") }}
      </button>
      <button v-if="layout.repositoryMode" type="button" class="rounded p-1 hover:bg-accent"
        :aria-label="t('common.close')" @click="layout.bottomOpen = layout.bottomMaximized = false">
        <X class="size-3.5" />
      </button>
    </div>

    <TerminalView
      v-if="terminalOpened"
      v-show="layout.activeBottomTab === 'terminal'"
      class="min-h-0 flex-1"
      :visible="layout.bottomOpen && layout.activeBottomTab === 'terminal'"
    />
    <div v-for="tab in gitTabs" v-show="layout.activeBottomTab === tab" :id="`git-panel-${tab}`" :key="tab"
      :aria-labelledby="`git-tab-${tab}`" class="flex min-h-0 flex-1 flex-col" role="tabpanel">
      <Teleport v-if="tab === 'log' && logOpened" :to="historyDock ?? 'body'" :disabled="!historyDock">
        <LogView :standalone="!!historyDock" />
      </Teleport>
      <ConsoleView v-if="tab === 'console' && layout.activeBottomTab === tab" />
      <WorktreesView v-if="tab === 'worktrees' && layout.activeBottomTab === tab" />
    </div>
    <div v-if="layout.activeBottomTab === 'update'" class="min-h-0 flex-1">
      <UpdateInfoView />
    </div>
  </div>
</template>

<style scoped>
.git-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow: auto;
  scrollbar-width: none;
}
.git-tabs > button {
  flex: none;
  height: 25px;
  border-radius: 6px;
  padding: 0 10px;
  font-size: 12px;
  white-space: nowrap;
}
.git-tabs > button:hover { background: rgb(var(--hover-surface)); }
.git-tabs > button[aria-selected="true"] {
  background: color-mix(in srgb, rgb(var(--workbench-accent)) 16%, rgb(var(--sidebar)));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, rgb(var(--workbench-accent)) 34%, transparent);
}
.git-tabs > button:focus-visible { outline-offset: -2px; }
</style>
