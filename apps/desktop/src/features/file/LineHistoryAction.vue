<script setup lang="ts">
import { History } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { lineLabel, type EditorRange } from "@/stores/lineHistory";

const { target } = defineProps<{ target: EditorRange & { run: () => void } }>();
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();
function show() {
  emit("close");
  target.run();
}
</script>

<template>
  <button type="button" role="menuitem" :data-line-history="lineLabel(target)" @click="show">
    <History />
    <span class="min-w-0 flex-1 text-left">{{
      t(target.start === target.end ? "lineHistory.showLine" : "lineHistory.showSelection")
    }}</span>
    <span class="shrink-0 text-[11px] tabular-nums text-muted-foreground">{{
      lineLabel(target)
    }}</span>
  </button>
</template>
