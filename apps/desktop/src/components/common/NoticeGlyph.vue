<script setup lang="ts">
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "@lucide/vue";
import type { ToastTone } from "@/composables/useToast";

withDefaults(defineProps<{ tone?: ToastTone }>(), { tone: "info" });
const icons = { info: Info, success: CircleCheck, warning: TriangleAlert, error: CircleAlert };
const tones = { info: "text-info", success: "text-success", warning: "text-warning", error: "text-destructive" };
</script>

<template>
  <component :is="icons[tone]" :class="['size-4 shrink-0', tones[tone]]" aria-hidden="true" />
</template>
