<script setup lang="ts">
import { defineAsyncComponent, ref, watch } from "vue";
import { Maximize2, Minimize2 } from "@lucide/vue";
import { useLayoutStore } from "@/stores/layoutStore";
import { useConsoleStore } from "@/stores/consoleStore";
import { useI18n } from "vue-i18n";
import type { DockSlot } from "@/stores/toolDock";
import LogView from "@/features/log/LogView.vue";
import UpdateInfoView from "@/features/sync/UpdateInfoView.vue";
import StashShelfView from "@/features/stash/StashShelfView.vue";
import WorktreesView from "@/features/worktrees/WorktreesView.vue";
import ConsoleView from "./ConsoleView.vue";
const TerminalView = defineAsyncComponent(() => import("@/features/terminal/TerminalView.vue"));

defineProps<{ dockSlot: DockSlot }>();
const layout = useLayoutStore();
const consoleStore = useConsoleStore();
const { t } = useI18n();

const terminalOpened = ref(false);
watch(
  () => layout.activeBottomTab,
  (tab) => {
    if (tab === "terminal") terminalOpened.value = true;
  },
  { immediate: true },
);
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-sidebar">
    <div class="flex h-8 shrink-0 items-center gap-1 border-b px-2" data-vcs-tool-header>
      <span class="truncate text-xs font-medium">{{ t(`toolWindows.${layout.activeVcsTool}`) }}</span>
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
    </div>

    <TerminalView
      v-if="terminalOpened"
      v-show="layout.activeBottomTab === 'terminal'"
      class="min-h-0 flex-1"
      :visible="layout.bottomOpen && layout.activeBottomTab === 'terminal'"
    />
    <ConsoleView v-if="layout.activeBottomTab === 'console'" />
    <div v-else-if="layout.activeBottomTab === 'update'" class="min-h-0 flex-1">
      <UpdateInfoView />
    </div>
    <div v-else-if="layout.activeBottomTab === 'stashesShelves'" class="min-h-0 flex-1">
      <StashShelfView mode="combined" />
    </div>
    <div v-else-if="layout.activeBottomTab === 'stash'" class="min-h-0 flex-1">
      <StashShelfView mode="stash" />
    </div>
    <div v-else-if="layout.activeBottomTab === 'shelf'" class="min-h-0 flex-1">
      <StashShelfView mode="shelf" />
    </div>
    <div v-else-if="layout.activeBottomTab === 'worktrees'" class="min-h-0 flex-1">
      <WorktreesView />
    </div>
    <div v-else-if="layout.activeBottomTab === 'log'" class="min-h-0 flex-1">
      <LogView />
    </div>
  </div>
</template>
