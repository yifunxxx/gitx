<script setup lang="ts">
import { GitBranch, LoaderCircle, CircleAlert, ListTodo } from "@lucide/vue";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useJobsStore, type JobUi } from "@/stores/jobsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useBranchesStore } from "@/stores/branchesStore";

const { t } = useI18n();
const jobs = useJobsStore();
const workspace = useWorkspaceStore();
const branches = useBranchesStore();
const primaryPercent = computed(() => {
  const value = jobs.running[0]?.percent;
  return value == null || !Number.isFinite(value) ? null : Math.round(Math.min(100, Math.max(0, value)));
});
const branchText = computed(() => {
  if (!workspace.isRepo) return t("status.noRepo");
  const b = workspace.branch;
  if (!b) return "…";
  if (b.detached) return `detached ${b.head}`;
  return b.head;
});

function jobTitle(job: JobUi) {
  return job.cancelling ? `${job.title} · ${t("status.jobCancelling")}` : job.title;
}
const busyText = computed(() =>
  jobs.count
    ? jobTitle(jobs.running[0]!)
    : jobs.refreshing
      ? t("status.jobsLoading")
      : jobs.refreshError
        ? t("status.jobsUnavailable")
        : t("status.idle"),
);
const visibleBusy = computed(() => {
  if (!jobs.count) return busyText.value;
  const percent = primaryPercent.value !== null
    ? ` · ${t("status.jobPercent", { percent: primaryPercent.value })}`
    : "";
  return busyText.value + percent;
});
const jobsTitle = computed(() => {
  const titles = jobs.running.map((job, index) => {
    const percent = index === 0 && primaryPercent.value !== null
      ? ` · ${t("status.jobPercent", { percent: primaryPercent.value })}`
      : "";
    return jobTitle(job) + percent + (job.message ? ` — ${job.message}` : "");
  });
  if (jobs.refreshError) titles.push(`${t("status.jobsRefreshFailed")} ${jobs.refreshError}`);
  if (jobs.refreshing) titles.push(t("status.jobsLoading"));
  return titles.join("\n") || busyText.value;
});

function toggleJobsPopup(event: MouseEvent) {
  if (jobs.popupOpen) {
    jobs.closePopup();
    return;
  }
  const target = event.currentTarget;
  if (!(target instanceof HTMLElement)) {
    jobs.openPopup();
    return;
  }
  const rect = target.getBoundingClientRect();
  // Anchor at the top of the indicator so the menu flips above the status bar.
  jobs.openPopup({ x: rect.left, y: rect.top });
}
</script>

<template>
  <footer
    class="flex h-6 shrink-0 items-center gap-3 px-2 text-[11px] text-muted-foreground"
  >
    <button
      type="button"
      class="flex items-center gap-1 hover:text-foreground disabled:opacity-50"
      :disabled="!workspace.isRepo"
      @click="branches.openPopup()"
    >
      <GitBranch class="h-3 w-3" />
      <span>{{ branchText }}</span>
      <span v-if="branches.hasUnfetched" class="text-info">↓•</span>
    </button>
    <div class="flex-1" />
    <button
      type="button"
      class="relative flex size-5 shrink-0 items-center justify-center rounded hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
      :aria-expanded="jobs.popupOpen"
      aria-haspopup="dialog"
      :aria-label="t('status.jobsTitle')"
      :title="jobsTitle"
      @click="toggleJobsPopup"
    >
      <LoaderCircle v-if="jobs.count || jobs.refreshing"
        class="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      <CircleAlert v-else-if="jobs.refreshError"
        class="size-3.5 text-destructive" aria-hidden="true" />
      <ListTodo v-else class="size-3.5" aria-hidden="true" />
      <span v-if="jobs.refreshError && (jobs.count || jobs.refreshing)"
        class="absolute right-0 top-0 size-1.5 rounded-full bg-destructive ring-1 ring-background"
        data-job-refresh-error aria-hidden="true" />
      <span v-else-if="jobs.count > 1"
        class="absolute -top-0.5 right-0 min-w-2.5 rounded-full bg-primary px-0.5 text-center text-[8px] leading-none tabular-nums text-primary-foreground"
        data-job-count aria-hidden="true">{{ jobs.count }}</span>
    </button>
    <span
      class="max-w-[min(42vw,280px)] truncate"
      :class="jobs.count ? 'text-foreground' : 'sr-only'"
      role="status"
      aria-live="polite"
    >{{ visibleBusy }}</span>
  </footer>
</template>
