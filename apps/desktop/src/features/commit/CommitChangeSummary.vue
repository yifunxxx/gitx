<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { FileChange } from "@/lib/backend";
import { countCommitChanges } from "./commitChangeSummary";

const props = defineProps<{ files: readonly FileChange[]; stagedHint?: string }>();
const { t } = useI18n();
const summary = computed(() => {
  const counts = countCommitChanges(props.files);
  const added =
    counts.added && counts.unversioned
      ? `${counts.added}+${counts.unversioned}`
      : Math.max(counts.added, counts.unversioned);
  return (
    [
      { kind: "added", count: added, label: "commit.statusAdded", compact: "+" },
      { kind: "modified", count: counts.modified, label: "commit.statusModified", compact: "*" },
      { kind: "deleted", count: counts.deleted, label: "commit.statusDeleted", compact: "-" },
    ] as const
  ).filter((item) => Boolean(item.count));
});
const description = computed(() =>
  [props.stagedHint, ...summary.value.map((item) => t(item.label, { count: item.count }))]
    .filter(Boolean)
    .join(" · "),
);
</script>

<template>
  <div
    v-if="summary.length"
    class="commit-summary"
    role="status"
    aria-live="polite"
    :aria-label="description"
    :title="description"
    data-commit-change-summary
  >
    <span v-if="stagedHint" class="font-medium text-foreground" data-commit-staged-scope>
      {{ t("commit.stagedScope") }}
    </span>
    <span
      v-for="item in summary"
      :key="item.kind"
      class="commit-summary-item"
      :class="`commit-summary-${item.kind}`"
    >
      <span class="commit-summary-full">{{ t(item.label, { count: item.count }) }}</span>
      <span class="commit-summary-compact" aria-hidden="true"
        >{{ item.compact }}{{ item.count }}</span
      >
    </span>
  </div>
</template>

<style>
.commit-summary-host {
  container-type: inline-size;
}
.commit-summary {
  display: inline-flex;
  min-width: 0;
  flex-wrap: wrap;
  max-width: 100%;
  justify-content: flex-end;
  align-items: center;
  gap: 2px 12px;
  white-space: nowrap;
  font-size: 12px;
  line-height: 1.4;
}
.commit-summary-item {
  display: inline-flex;
  max-width: 100%;
  align-items: center;
  gap: 3px;
}
.commit-summary-added {
  color: rgb(var(--vcs-added));
}
.commit-summary-modified {
  color: rgb(var(--vcs-modified));
}
.commit-summary-deleted {
  color: rgb(var(--vcs-deleted));
}
.commit-summary-compact {
  display: none;
  font-variant-numeric: tabular-nums;
}
@container (max-width: 380px) {
  .commit-summary {
    gap: 2px 8px;
  }
  .commit-summary-full {
    display: none;
  }
  .commit-summary-compact {
    display: inline;
    white-space: normal;
    overflow-wrap: anywhere;
  }
}
</style>
