<script setup lang="ts">
import GlassMaterial from "@/components/glass/GlassMaterial.vue";
import { useLayoutStore } from "@/stores/layoutStore";
import { useI18n } from "vue-i18n";
import { onBeforeUnmount, watch } from "vue";
import { activeFileDrag, currentFileDrag } from "@/features/file-tree/fileDrag";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const layout = useLayoutStore();
const workspace = useWorkspaceStore();
const { t } = useI18n();
let dragTimer: ReturnType<typeof setTimeout> | undefined;
function currentDrag() {
  return currentFileDrag(
    workspace.folderPath,
    workspace.navigationToken(),
    workspace.appliedOpenToken(),
  );
}
function hoverCommit(event: DragEvent) {
  const source = currentDrag();
  if (!source) {
    leaveCommit();
    return;
  }
  event.preventDefault();
  if (!dragTimer)
    dragTimer = setTimeout(() => {
      dragTimer = undefined;
      if (currentDrag() === source) layout.showLeftTab("commit");
    }, 450);
}
function leaveCommit() {
  clearTimeout(dragTimer);
  dragTimer = undefined;
}
watch(
  [
    activeFileDrag,
    () => workspace.folderPath,
    () => workspace.navigationToken(),
    () => workspace.appliedOpenToken(),
  ],
  leaveCommit,
  { flush: "sync" },
);
onBeforeUnmount(leaveCommit);
</script>

<template>
  <aside
    class="glass-chrome flex w-8 shrink-0 flex-col items-center gap-1 border-r bg-dbx-chrome py-2"
  >
    <button
      data-gitx-glass="tab"
      type="button"
      :aria-pressed="
        layout.activeLeftTab === 'commit' && (layout.leftOpen || layout.commitTwMode === 'float')
      "
      class="writing-vertical rotate-180 rounded px-1 py-2 text-[10px] tracking-wide text-muted-foreground hover:bg-accent"
      style="writing-mode: vertical-rl"
      :class="
        layout.activeLeftTab === 'commit' && (layout.leftOpen || layout.commitTwMode === 'float')
          ? 'bg-accent text-foreground'
          : ''
      "
      @click="layout.toggleLeftTab('commit')"
      @dragover="hoverCommit"
      @dragleave="leaveCommit"
      @drop.prevent="leaveCommit"
    >
        <GlassMaterial kind="tab" :pull="false" />
      Commit
    </button>
    <button
      data-gitx-glass="tab"
      type="button"
      :aria-pressed="layout.activeLeftTab === 'file' && layout.leftOpen"
      class="writing-vertical rotate-180 rounded px-1 py-2 text-[10px] tracking-wide text-muted-foreground hover:bg-accent"
      style="writing-mode: vertical-rl"
      :class="layout.activeLeftTab === 'file' && layout.leftOpen ? 'bg-accent text-foreground' : ''"
      @click="layout.toggleLeftTab('file')"
    >
      <GlassMaterial kind="tab" :pull="false" />
      {{ t("toolWindows.file") }}
    </button>
    <div class="flex-1" />
    <button
      data-gitx-glass="tab"
      type="button"
      :aria-pressed="layout.bottomOpen"
      class="rounded px-1 py-2 text-[10px] tracking-wide text-muted-foreground hover:bg-accent"
      style="writing-mode: vertical-rl"
      :class="layout.bottomOpen ? 'bg-accent text-foreground' : ''"
      @click="layout.bottomOpen = !layout.bottomOpen"
    >
        <GlassMaterial kind="tab" :pull="false" />
      Git
    </button>
  </aside>
</template>
