<script setup lang="ts">
import { retireSurface } from "@/components/common/surfaceMotion";
import { Bell, Minus, X } from "@lucide/vue";
import { watchEffect } from "vue";
import { useI18n } from "vue-i18n";
import NoticeGlyph from "@/components/common/NoticeGlyph.vue";
import { clearNotifications, expireNotificationAction, markNotificationsRead, removeNotification, useNotifications } from "@/composables/useNotifications";
import { dismissToast } from "@/composables/useToast";
import type { Notice } from "@/composables/useNotifications";
import { useLayoutStore } from "@/stores/layoutStore";

const { t } = useI18n();
const layout = useLayoutStore();
const notices = useNotifications();
watchEffect(() => {
  if (layout.notificationsOpen) markNotificationsRead();
});
function runAction(notice: Notice) {
  const { action, id } = notice;
  if (!action || action.disabled?.() || action.onClick() === false) return;
  expireNotificationAction(id);
  dismissToast(id);
}
function close() {
  layout.notificationsOpen = false;
  document.querySelector<HTMLElement>('[data-tool="notifications"]')?.focus();
}
</script>

<template>
  <section class="notification-panel flex h-full min-h-0 flex-col bg-sidebar" :aria-label="t('notifications.title')">
    <header class="flex h-8 shrink-0 items-center justify-between gap-2 px-3 text-xs font-medium">
      <h2>{{ t('notifications.title') }}</h2>
      <button type="button" class="rounded p-1 hover:bg-hover-surface" :aria-label="t('notifications.close')"
        :title="t('notifications.close')" @click="close"><Minus class="size-4" /></button>
    </header>
    <div v-if="!notices.length" class="grid flex-1 place-content-center justify-items-center gap-2 text-xs text-muted-foreground">
      <Bell class="size-6 opacity-60" aria-hidden="true" />
      <p>{{ t('notifications.empty') }}</p>
    </div>
    <template v-else>
      <div class="flex items-center justify-between gap-2 px-3 py-1 text-xs">
        <h3 id="notification-timeline" class="font-medium">{{ t('notifications.timeline') }}</h3>
        <button type="button" class="rounded px-1.5 py-1 text-accent-ink hover:bg-hover-surface"
          @click="clearNotifications">{{ t('notifications.clear') }}</button>
      </div>
      <ol class="relative min-h-0 flex-1 space-y-1.5 overflow-auto overscroll-contain px-2 pb-2"
        aria-labelledby="notification-timeline">
        <TransitionGroup name="notice" @before-leave="retireSurface">
          <li v-for="notice in notices" :key="notice.id"
            class="flex items-start gap-2 rounded-md bg-background p-2 text-xs">
            <NoticeGlyph :tone="notice.tone" class="mt-0.5" />
            <div class="min-w-0 flex-1">
              <p class="break-words font-medium">{{ notice.title }}</p>
              <p v-if="notice.description" class="mt-0.5 whitespace-pre-wrap break-words text-muted-foreground">{{ notice.description }}</p>
              <button v-if="notice.action" type="button" data-notification-action
                class="mt-1.5 rounded px-1.5 py-1 text-left font-medium text-accent-ink hover:bg-hover-surface focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                :disabled="notice.action.disabled?.()" @click="runAction(notice)">{{ notice.action.label }}</button>
              <time class="mt-1 block text-[10px] text-muted-foreground" :datetime="new Date(notice.createdAt).toISOString()">{{ new Date(notice.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }}</time>
            </div>
            <button type="button" class="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-hover-surface"
              :aria-label="t('notifications.dismiss')" :title="t('notifications.dismiss')" @click="removeNotification(notice.id)"><X class="size-3.5" /></button>
          </li>
        </TransitionGroup>
      </ol>
    </template>
  </section>
</template>
