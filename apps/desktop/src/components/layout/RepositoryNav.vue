<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { Archive, Bell, Folder, GitGraph, GitPullRequest, Layers, Terminal, SquareTerminal, ArrowDownToLine } from "@lucide/vue";
import { useLayoutStore } from "@/stores/layoutStore";
import { useChangesStore } from "@/stores/changesStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useStashShelfStore } from "@/stores/stashShelfStore";
import { useNotifications } from "@/composables/useNotifications";
import BranchesPane from "@/features/branches/BranchesPane.vue";
import { useCommitDragHover } from "@/features/file-tree/useCommitDragHover";
import { runAction } from "@/actions";

const { t } = useI18n();
const layout = useLayoutStore();
const workspace = useWorkspaceStore();
const changes = useChangesStore();
const stash = useStashShelfStore();
const notices = useNotifications();
const { commitDrag, showChanges } = useCommitDragHover();
const unread = computed(() => notices.value.filter(n => !n.read).length);
const panels = [
  ["terminal", Terminal, "terminal"], ["console", SquareTerminal, "console"],
  ["update", ArrowDownToLine, "updateInfo"],
] as const;
function viewStash() {
  void runAction("Git.Show.Stash", {
    repoIds: workspace.repoId ? [workspace.repoId] : [], selection: {},
    source: "toolbar", place: "RepositoryNav", folderPath: workspace.folderPath,
  });
}
function resize(width: number) {
  layout.navWidth = Math.round(Math.max(154, Math.min(460, window.innerWidth * 0.34, width)));
}
function drag(event: PointerEvent) {
  if (event.buttons === 1 && (event.currentTarget as HTMLElement).hasPointerCapture(event.pointerId))
    resize(event.clientX);
}
function step(event: KeyboardEvent, amount: number) {
  const node = event.currentTarget as HTMLElement;
  resize((node.parentElement?.offsetWidth ?? 200) + amount);
}
</script>

<template>
  <nav class="repo-nav relative flex shrink-0 flex-col border-y border-r bg-sidebar text-xs"
    :style="{ width: layout.navWidth ? layout.navWidth + 'px' : '18vw' }" :aria-label="t('repoNav.repository')">
    <div class="space-y-0.5 border-b p-2">
      <button :aria-pressed="layout.repositoryPage === 'history'" @click="layout.showHistory()">
        <GitGraph /> {{ t("repoNav.history") }}
      </button>
      <button :aria-pressed="layout.repositoryPage === 'commit' && layout.commitContent === 'changes'"
        v-bind="commitDrag" @click="showChanges">
        <GitPullRequest /> {{ t("repoNav.changes") }}
        <span v-if="changes.changeCount" class="badge">{{ changes.changeCount }}</span>
      </button>
    </div>
    <div class="min-h-0 flex-1">
      <BranchesPane navigation class="!border-r-0" @filter-history="layout.showHistory()" />
    </div>
    <div class="space-y-0.5 border-t p-2">
      <button :aria-pressed="layout.repositoryPage === 'commit' && layout.commitContent !== 'changes'" @click="viewStash">
        <Archive /> {{ t('repoNav.stashes') }}
        <span v-if="stash.stashes.length" class="badge">{{ stash.stashes.length }}</span>
      </button>
      <button :aria-pressed="layout.bottomOpen && layout.activeBottomTab === 'worktrees'" @click="layout.togglePanel('worktrees')">
        <Layers /> {{ t("toolTabs.worktrees") }}
      </button>
      <button :aria-pressed="layout.repositoryPage === 'file'" @click="layout.showLeftTab('file')">
        <Folder /> {{ t("repoNav.files") }}
      </button>
    </div>
    <div class="flex justify-between border-t px-2 py-1">
      <button v-for="[id, icon, label] in panels" :key="id" class="icon"
        :aria-label="t('toolWindows.' + label)" :title="t('toolWindows.' + label)"
        :aria-pressed="layout.bottomOpen && layout.activeBottomTab === id" @click="layout.togglePanel(id)">
        <component :is="icon" />
      </button>
      <button class="icon relative" data-tool="notifications" :title="t('notifications.title')"
        :aria-label="t('notifications.title')" :aria-pressed="layout.notificationsOpen"
        @click="layout.notificationsOpen = !layout.notificationsOpen">
        <Bell /><span v-if="unread" class="absolute right-1 top-1 size-1.5 rounded-full bg-primary" />
      </button>
    </div>
    <div role="separator" tabindex="0" aria-orientation="vertical" :aria-label="t('repoNav.resize')"
      class="absolute -right-0.5 inset-y-0 z-10 w-1 cursor-col-resize touch-none hover:bg-primary/40"
      @pointerdown="($event.currentTarget as HTMLElement).setPointerCapture($event.pointerId)"
      @pointermove="drag" @dblclick="layout.navWidth = 0"
      @keydown.left.prevent="step($event,-12)" @keydown.right.prevent="step($event,12)" />
  </nav>
</template>

<style scoped>
.repo-nav :deep([data-current-ref]) { color: rgb(var(--accent-ink)); background: rgb(var(--accent-tone) / .09); }
.repo-nav :deep([data-branch-group^="section:"]) { width: calc(100% - 8px); }
.repo-nav { min-width: 154px; max-width: min(34vw,460px); }
button {
  display: flex; align-items: center; gap: 9px; width: 100%; height: 30px;
  border-radius: 5px; padding: 0 9px; text-align: left; font-weight: 500;
}
button :deep(svg) { width: 15px; height: 15px; flex: none; color: rgb(var(--muted-foreground)); }
button.icon { width: 30px; justify-content: center; padding: 0; }
button:hover { background: rgb(var(--hover-surface)); }
button[aria-pressed="true"] { background: rgb(var(--accent-tone) / .17); }
button[aria-pressed="true"] :deep(svg) { color: rgb(var(--accent-ink)); }
.badge { margin-left: auto; border-radius: 9px; padding: 0 6px; font-size: 11px; background: rgb(var(--accent-tone) / .2); }
</style>
