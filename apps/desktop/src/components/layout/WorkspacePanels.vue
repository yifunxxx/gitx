<script setup lang="ts">
import { computed } from "vue";
import { Pane, Splitpanes } from "splitpanes";
import { useLayoutStore } from "@/stores/layoutStore";

const layout = useLayoutStore();
const props = defineProps({
  bottomVisible: { type: Boolean, default: undefined },
  canMaximize: { type: Boolean, default: undefined },
});
const bottomVisible = computed(() => props.bottomVisible ?? layout.bottomOpen);
const canMaximize = computed(() => props.canMaximize ?? bottomVisible.value);
const maximized = computed(() => canMaximize.value && layout.bottomMaximized);
const bottomSize = computed(() => Math.min(80, Math.max(15, layout.bottomSize)));
function resized(payload: { event?: Event; panes: { size: number }[] }) {
  // Programmatic changes (maximize, hide, restore) must not replace the user's
  // saved split. Both toolbar and divider double-click use the same state.
  if (payload.event && bottomVisible.value && !maximized.value && payload.panes[1]) {
    layout.bottomSize = Math.min(80, Math.max(15, payload.panes[1].size));
  }
}
</script>

<template>
  <Splitpanes
    class="workspace-panels default-theme h-full"
    :class="{ 'workspace-panels-single': maximized || !bottomVisible }"
    horizontal
    :maximize-panes="false"
    @resized="resized"
    @splitter-dblclick="canMaximize && (layout.bottomMaximized = !layout.bottomMaximized)"
  >
    <Pane
      key="editor"
      :size="maximized ? 0 : bottomVisible ? 100 - bottomSize : 100"
      :min-size="maximized ? 0 : 20"
      :max-size="maximized ? 0 : 100"
      :aria-hidden="maximized || undefined"
      :inert="maximized || undefined"
      ><slot name="editor"
    /></Pane>
    <Pane
      key="git"
      :size="bottomVisible ? (maximized ? 100 : bottomSize) : 0"
      :min-size="bottomVisible ? 15 : 0"
      :max-size="bottomVisible ? (maximized ? 100 : 80) : 0"
      :inert="!bottomVisible || undefined"
      :aria-hidden="!bottomVisible || undefined"
      ><div v-show="bottomVisible" class="h-full min-h-0"><slot name="git" /></div
    ></Pane>
  </Splitpanes>
</template>

<style>
/* Stable panes retain their content and avoid splitpanes' add/remove sizing pass. */
.workspace-panels-single > .splitpanes__splitter {
  display: none;
}
.workspace-panels > .splitpanes__pane {
  transition: none;
}
</style>
