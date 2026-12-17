<script setup lang="ts">
import { Bell, GitBranch, LoaderCircle, CircleAlert, ListTodo } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useJobsStore, type JobUi } from "@/stores/jobsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useBranchesStore } from "@/stores/branchesStore";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import NoticeGlyph from "@/components/common/NoticeGlyph.vue";
import { clearNotifications, markNotificationsRead, useNotifications } from "@/composables/useNotifications";

const { t } = useI18n();
const jobs = useJobsStore();
const workspace = useWorkspaceStore();
const branches = useBranchesStore();
const notices = useNotifications();
const notificationsOpen = ref(false);
const notificationAnchor = ref({ x: 0, y: 0 });
const unread = computed(() => notices.value.filter((notice) => !notice.read).length);
const primaryPercent = computed(() => {
  const value = jobs.running[0]?.percent;
  return value == null || !Number.isFinite(value) ? null : Math.round(Math.min(100, Math.max(0, value)));
});
watch(unread, () => { if (notificationsOpen.value) markNotificationsRead(); });

function toggleNotifications(event: MouseEvent) {
  if (notificationsOpen.value) {
    notificationsOpen.value = false;
    return;
  }
  if (!(event.currentTarget instanceof HTMLElement)) return;
  const rect = event.currentTarget.getBoundingClientRect();
  notificationAnchor.value = { x: rect.right - 360, y: rect.top };
  jobs.closePopup();
  markNotificationsRead();
  notificationsOpen.value = true;
}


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
  notificationsOpen.value = false;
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
    class="glass-chrome flex h-6 shrink-0 items-center gap-3 border-t bg-dbx-chrome px-2 text-[11px] text-muted-foreground"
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
    <button type="button" class="flex shrink-0 items-center gap-1 rounded px-1 hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring"
      aria-haspopup="dialog" :aria-expanded="notificationsOpen" :aria-label="t('notifications.title')"
      :title="t('notifications.unread', { count: unread })" @click="toggleNotifications">
      <Bell class="size-3.5" aria-hidden="true" />
      <span v-if="unread" class="rounded bg-primary px-1 text-primary-foreground tabular-nums" data-notification-count>{{ unread }}</span>
    </button>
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
    <span class="sr-only" role="status" aria-live="polite">{{ busyText }}</span>
  </footer>
  <ContextMenuSurface role="dialog" :label="t('notifications.title')" :open="notificationsOpen"
    :anchor-x="notificationAnchor.x" :anchor-y="notificationAnchor.y" :width="360"
    :estimated-height="Math.min(notices.length, 6) * 64 + 72"
    min-width-class="w-[360px] max-w-[calc(100vw-20px)]" @close="notificationsOpen = false">
    <div class="flex items-center justify-between gap-2 border-b px-2.5 py-2">
      <h2 class="text-xs font-semibold">{{ t('notifications.title') }}</h2>
      <button type="button" class="rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent disabled:opacity-50"
        :disabled="!notices.length" @click="clearNotifications">{{ t('notifications.clear') }}</button>
    </div>
    <p v-if="!notices.length" class="px-2.5 py-4 text-xs text-muted-foreground">{{ t('notifications.empty') }}</p>
    <ul v-else class="max-h-80 divide-y overflow-auto overscroll-contain">
      <li v-for="notice in notices" :key="notice.id" class="flex items-start gap-2 px-2.5 py-2 text-xs">
        <NoticeGlyph :tone="notice.tone" class="mt-0.5" />
        <div class="min-w-0 flex-1">
          <div class="flex items-baseline gap-2">
            <p class="min-w-0 flex-1 break-words font-medium">{{ notice.title }}</p>
            <time class="shrink-0 text-[10px] text-muted-foreground" :datetime="new Date(notice.createdAt).toISOString()">{{ new Date(notice.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }}</time>
          </div>
          <p v-if="notice.description" class="mt-0.5 whitespace-pre-wrap break-words text-muted-foreground">{{ notice.description }}</p>
        </div>
      </li>
    </ul>
  </ContextMenuSurface>
</template>
