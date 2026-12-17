<script setup lang="ts">
import { ArrowDownLeft, ArrowUpRight } from "@lucide/vue";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
const props = withDefaults(defineProps<{ ahead?: number; behind?: number; unfetched?: boolean; showCounts?: boolean }>(), { ahead: 0, behind: 0, showCounts: true });
const { t } = useI18n();
const incoming = computed(() => [props.behind > 0 ? t("branchSync.incoming", { count: props.behind }) : "", props.unfetched ? t("branchSync.unfetched") : ""].filter(Boolean).join(" · "));
const outgoing = computed(() => t("branchSync.outgoing", { count: props.ahead }));
const count = (n: number) => n > 99 ? "99+" : n;
</script>

<template>
  <span v-if="ahead > 0 || behind > 0 || unfetched" class="sync">
    <span v-if="behind > 0 || unfetched" role="img" :aria-label="incoming" :title="incoming" data-sync-direction="incoming">
      <ArrowDownLeft :size="12" aria-hidden="true" /><span v-if="showCounts && behind > 0">{{ count(behind) }}</span>
    </span>
    <span v-if="ahead > 0" role="img" :aria-label="outgoing" :title="outgoing" data-sync-direction="outgoing">
      <ArrowUpRight :size="12" aria-hidden="true" /><span v-if="showCounts">{{ count(ahead) }}</span>
    </span>
  </span>
</template>

<style scoped>
.sync, .sync > span { display: inline-flex; align-items: center; flex: none; }
.sync { gap: 3px; font-family: var(--font-mono); font-size: 11px; line-height: 1; }
.sync > span { gap: 1px; }
[data-sync-direction="incoming"] { color: rgb(var(--workbench-accent)); }
[data-sync-direction="outgoing"] { color: rgb(var(--success)); }
</style>
