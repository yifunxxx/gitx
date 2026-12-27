<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { ChevronLeft, ChevronRight } from "@lucide/vue";

const props = defineProps<{ activeKey: string; activation?: number }>();
const { t } = useI18n();
const bar = ref<HTMLElement | null>(null);
const viewport = ref<HTMLElement | null>(null);
const track = ref<HTMLElement | null>(null);
const overflow = ref(false);
const canLeft = ref(false);
const canRight = ref(false);
let observer: ResizeObserver | undefined;

function updateEdges() {
  const el = viewport.value;
  if (!el) return;
  canLeft.value = el.scrollLeft > 1;
  canRight.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
}

function reveal(button: HTMLElement | null | undefined) {
  const el = viewport.value;
  // Include the close button and focus outline. Only scroll this strip, never
  // the surrounding split panes or the editor behind it.
  const tab = button?.parentElement;
  if (!el?.clientWidth || !tab) return;
  const bounds = el.getBoundingClientRect();
  const item = tab.getBoundingClientRect();
  const inset = Math.max(0, Math.min(6, (bounds.width - item.width) / 2));
  const left = item.left - bounds.left - inset;
  const right = item.right - bounds.right + inset;
  // Also stop an in-flight page animation when this tab is already visible.
  el.scrollLeft += left < -0.5 ? left : right > 0.5 ? right : 0;
}

function revealActive() {
  reveal(track.value?.querySelector<HTMLElement>('[data-editor-key][aria-pressed="true"]'));
  updateEdges();
}

function measure() {
  if (!bar.value?.clientWidth || !track.value) return;
  // Compare the full available width, independent of the arrow buttons.
  const needed = track.value.offsetWidth > bar.value.clientWidth;
  if (overflow.value !== needed) {
    overflow.value = needed;
    void nextTick(revealActive);
  } else revealActive();
}

function focusTab(key: string) {
  const button = Array.from(
    track.value?.querySelectorAll<HTMLButtonElement>("[data-editor-key]") ?? [],
  ).find((entry) => entry.dataset.editorKey === key);
  button?.focus({ preventScroll: true });
  reveal(button);
}

function onFocus(event: FocusEvent) {
  const button = event.target;
  if (button instanceof HTMLElement && button.matches("[data-editor-key]:focus-visible"))
    reveal(button);
}

function wheel(event: WheelEvent) {
  const el = viewport.value;
  if (
    !el ||
    !overflow.value ||
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    event.deltaX ||
    !event.deltaY
  )
    return;
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientWidth : 1;
  const previous = el.scrollLeft;
  el.scrollLeft += event.deltaY * unit;
  if (previous !== el.scrollLeft) event.preventDefault();
}

function page(direction: number) {
  const el = viewport.value;
  if (!el) return;
  const smooth = window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches;
  el.scrollBy({ left: direction * el.clientWidth * 0.75, behavior: smooth ? "smooth" : "instant" });
}

watch([() => props.activeKey, () => props.activation], revealActive, { flush: "post" });
onMounted(() => {
  measure();
  if (!bar.value || !track.value || typeof ResizeObserver === "undefined") return;
  observer = new ResizeObserver(measure);
  observer.observe(bar.value);
  observer.observe(track.value);
});
onBeforeUnmount(() => observer?.disconnect());
defineExpose({ focusTab });
</script>

<template>
  <div
    ref="bar"
    class="flex h-8 min-w-0 shrink-0 items-center border-b bg-dbx-content text-xs [container-type:inline-size]"
  >
    <div
      ref="viewport"
      class="tab-viewport h-full min-w-0 flex-1 overflow-x-auto overflow-y-hidden"
      @focusin="onFocus"
      @scroll="updateEdges"
      @wheel="wheel"
    >
      <div ref="track" class="flex h-full w-max items-center gap-1 px-1.5">
        <slot />
      </div>
    </div>
    <div v-if="overflow" class="flex shrink-0 items-center border-l px-1">
      <button
        v-for="side in ['left', 'right'] as const"
        :key="side"
        type="button"
        :data-tab-scroll="side"
        :aria-label="t(side === 'left' ? 'editorTabs.scrollLeft' : 'editorTabs.scrollRight')"
        :title="t(side === 'left' ? 'editorTabs.scrollLeft' : 'editorTabs.scrollRight')"
        :disabled="side === 'left' ? !canLeft : !canRight"
        class="inline-grid size-6 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-35"
        @click="page(side === 'left' ? -1 : 1)"
      >
        <ChevronLeft v-if="side === 'left'" class="size-4" aria-hidden="true" />
        <ChevronRight v-else class="size-4" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
/* The global WebView scrollbar would take 10px out of this single row. */
.tab-viewport {
  scrollbar-width: none;
}
.tab-viewport::-webkit-scrollbar {
  display: none;
}
</style>
