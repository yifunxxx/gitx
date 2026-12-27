<script setup lang="ts">
import { computed, useTemplateRef } from "vue";
import Tooltip from "./Tooltip.vue";
import TooltipContent from "./TooltipContent.vue";
import TooltipTrigger from "./TooltipTrigger.vue";

const props = withDefaults(
  defineProps<{
    text: string;
    side?: "top" | "right" | "bottom" | "left";
    disabled?: boolean;
    anchorToToolbar?: boolean;
  }>(),
  { side: "bottom", disabled: false },
);
const trigger = useTemplateRef<InstanceType<typeof TooltipTrigger>>("trigger");
// Align with the trigger horizontally while clearing every row of a wrapping toolbar.
const reference = computed(() => {
  if (!props.anchorToToolbar) return;
  const el = trigger.value?.$el;
  if (!(el instanceof Element)) return;
  const row = el.closest('[role="toolbar"]');
  if (!row) return;
  return {
    contextElement: row,
    getBoundingClientRect() {
      const bounds = row.getBoundingClientRect();
      const button = el.getBoundingClientRect();
      return new DOMRect(button.left, bounds.top, button.width, bounds.height);
    },
  };
});
</script>

<template>
  <slot v-if="disabled || !text" />
  <Tooltip v-else :delay-duration="350">
    <TooltipTrigger ref="trigger" :reference="reference">
      <slot />
    </TooltipTrigger>
    <TooltipContent :side="side">{{ text }}</TooltipContent>
  </Tooltip>
</template>
