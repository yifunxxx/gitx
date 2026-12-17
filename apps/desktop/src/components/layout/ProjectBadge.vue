<script setup lang="ts">
import { computed } from "vue";
import { folderDisplayName } from "@/lib/workspacePath";

const props = defineProps<{ path: string }>();
const initials = computed(() => {
  const name = folderDisplayName(props.path) ?? props.path;
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
  return (words.length > 1 ? words.slice(0, 2).map((word) => Array.from(word)[0]).join("")
    : Array.from(words[0] ?? name).slice(0, 2).join("")).toUpperCase();
});
</script>

<template>
  <span aria-hidden="true" class="inline-grid size-5 shrink-0 place-items-center overflow-hidden rounded bg-emerald-700 text-[10px] font-semibold leading-none text-white">
    {{ initials }}
  </span>
</template>
