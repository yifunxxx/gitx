<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import type { EditorView } from "@codemirror/view";
import type { DiffHunk } from "@/lib/backend";
import { changeBands, visibleBands } from "./diffBands";

const props = defineProps<{
  views: () => [EditorView | null, EditorView | null];
  hunks: DiffHunk[];
  collapsed: boolean;
}>();
const bands = computed(() => changeBands(props.hunks, props.collapsed));
const host = ref<HTMLDivElement>();
const extent = ref(0);
const paths = shallowRef<ReturnType<typeof visibleBands>>([]);
let frame = 0;
function schedule() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const [left, right] = props.views();
    if (!host.value || !left || !right) {
      paths.value = [];
      return;
    }
    const box = host.value.getBoundingClientRect();
    const gutter = right.scrollDOM.querySelector(".cm-gutters")?.getBoundingClientRect().width ?? 0;
    extent.value = box.width + gutter;
    paths.value = visibleBands(bands.value, left, right, box.top, box.width, gutter);
  });
}
watch(bands, schedule, { immediate: true, flush: "post" });
onBeforeUnmount(() => cancelAnimationFrame(frame));
defineExpose({ schedule });
</script>

<template>
  <div ref="host" aria-hidden="true" class="diff-bands pointer-events-none relative bg-muted/30">
    <svg class="absolute left-0 top-0 z-[4] h-full overflow-hidden" :width="extent">
      <g v-for="band in paths" :key="band.index" :class="band.kind">
        <path :d="band.path" />
        <path :d="band.continuation" opacity="0.32" />
      </g>
    </svg>
  </div>
</template>

<style scoped>
.diff-bands path {
  stroke-width: 1;
  stroke-opacity: 0.65;
}
.insert {
  fill: rgb(var(--diff-insert-bg) / 0.9);
  stroke: rgb(var(--gutter-added));
}
.delete {
  fill: rgb(var(--diff-delete-bg) / 0.9);
  stroke: rgb(var(--gutter-deleted));
}
.modify {
  fill: rgb(var(--diff-modify-bg) / 0.55);
  stroke: rgb(var(--gutter-modified));
}
</style>
