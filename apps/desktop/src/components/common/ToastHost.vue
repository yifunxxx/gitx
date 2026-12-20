<script setup lang="ts">
import { X } from "@lucide/vue";
import NoticeGlyph from "./NoticeGlyph.vue";
import { dismissToast, useToasts } from "@/composables/useToast";
import type { ToastAction } from "@/composables/useToast";

const toasts = useToasts();

function onAction(id: string, action: ToastAction) {
  if (action.disabled?.()) return;
  if (action.onClick() !== false) dismissToast(id);
}
</script>

<template>
  <div
    class="pointer-events-none fixed bottom-8 right-3 z-[99999] flex max-h-[calc(100vh-4rem)] w-[min(380px,calc(100vw-24px))] flex-col items-end gap-2 overflow-auto"
  >
    <TransitionGroup
      enter-active-class="motion-safe:transition motion-safe:duration-200 motion-safe:ease-out"
      enter-from-class="motion-safe:translate-y-2 motion-safe:opacity-0"
      leave-active-class="motion-safe:transition motion-safe:duration-150 motion-safe:ease-in"
      leave-to-class="motion-safe:translate-y-1 motion-safe:opacity-0"
    >
      <div
        v-for="t in toasts"
        :key="t.id"
        class="pointer-events-auto flex w-full shrink-0 items-start gap-2 rounded-lg border bg-popover p-2.5 text-xs text-popover-foreground shadow-lg ring-1 ring-foreground/10"
        :role="t.tone === 'error' ? 'alert' : 'status'"
      >
        <NoticeGlyph :tone="t.tone" class="mt-0.5" />
        <div class="min-w-0 flex-1">
          <div class="break-words font-semibold">{{ t.title }}</div>
          <div
            v-if="t.description"
            class="mt-0.5 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-muted-foreground"
          >
            {{ t.description }}
          </div>
        </div>
        <button
          v-if="t.action"
          class="shrink-0 rounded px-1 py-0.5 text-xs font-medium text-accent-ink underline focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          type="button"
          :disabled="t.action.disabled?.()"
          @click="onAction(t.id, t.action)"
        >
          {{ t.action.label }}
        </button>
        <button
          class="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          type="button"
          :aria-label="$t('common.dismiss')"
          :title="$t('common.dismiss')"
          @click="dismissToast(t.id)"
        >
          <X class="size-4" aria-hidden="true" />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>
