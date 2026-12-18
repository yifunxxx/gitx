<script setup lang="ts">
import { ChevronDown, LoaderCircle } from "@lucide/vue";
import { useI18n } from "vue-i18n";

defineProps<{ busy: boolean; blocked: boolean }>();
const emit = defineEmits<{ load: [] }>();
const { t } = useI18n();
</script>

<template>
  <div class="sticky left-0 flex h-8 items-center justify-center">
    <button
      data-log-load-more
      type="button"
      class="inline-flex h-6 min-w-28 items-center justify-center gap-1 rounded px-2 text-xs text-muted-foreground transition-colors focus-visible:outline-ring motion-reduce:transition-none"
      :class="blocked ? 'cursor-default' : 'hover:bg-hover-surface hover:text-foreground'"
      :aria-disabled="blocked"
      :aria-busy="busy"
      @click="!blocked && emit('load')"
    >
      <LoaderCircle v-if="busy" class="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      <ChevronDown v-else class="h-3.5 w-3.5" aria-hidden="true" />
      {{ busy ? t("log.loadingMore") : t("log.loadMore") }}
    </button>
  </div>
</template>
