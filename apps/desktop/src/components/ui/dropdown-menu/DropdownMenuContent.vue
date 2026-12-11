<script setup lang="ts">
import GlassMaterial from "@/components/glass/GlassMaterial.vue";
import {
  DropdownMenuContent,
  DropdownMenuPortal,
  type DropdownMenuContentProps,
} from "reka-ui";
import { cn } from "@/lib/utils";

const props = withDefaults(
  defineProps<DropdownMenuContentProps & { class?: string }>(),
  {
    sideOffset: 4,
    align: "end",
  },
);
</script>

<template>
  <DropdownMenuPortal>
    <DropdownMenuContent
      data-gitx-glass="surface"
      class="dbx-floating-surface"
      v-bind="props"
      :class="
        cn(
          'z-[100] min-w-40 overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10 animate-in fade-in-0 zoom-in-95',
          props.class,
        )
      "
    >
      <GlassMaterial kind="surface" />
      <slot />
    </DropdownMenuContent>
  </DropdownMenuPortal>
</template>
