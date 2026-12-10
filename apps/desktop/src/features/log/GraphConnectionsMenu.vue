<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import { useI18n } from "vue-i18n";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import type { GraphJump } from "./longGraphEdges";

type ConnectionAction = {
  jump: GraphJump;
  run: () => Promise<void>;
  label: string;
  subject: string;
  title: string;
};
const props = defineProps<{ actions: ConnectionAction[]; disabled: boolean }>();
const emit = defineEmits<{ select: [action: ConnectionAction] }>();
const { t } = useI18n();
const id = useId();
const trigger = ref<HTMLButtonElement | null>(null);
const surface = ref<InstanceType<typeof ContextMenuSurface> | null>(null);
const open = ref(false);
const focusOnOpen = ref(true);
let openTimer: ReturnType<typeof setTimeout> | undefined;
let closeTimer: ReturnType<typeof setTimeout> | undefined;
let disposed = false;
let keyboardNavigation = false;

function clearTimers() {
  clearTimeout(openTimer);
  clearTimeout(closeTimer);
  openTimer = closeTimer = undefined;
}
function close() {
  clearTimers();
  open.value = false;
}
async function show(keyboard = true) {
  clearTimers();
  if (disposed || props.disabled || !trigger.value?.isConnected) return;
  keyboardNavigation = keyboard;
  focusOnOpen.value = keyboard;
  open.value = true;
  await nextTick();
  if (open.value && keyboard) surface.value?.focusFirst();
}
function hover(event: PointerEvent) {
  if (event.pointerType === "touch") return;
  clearTimers();
  if (!open.value) openTimer = setTimeout(() => void show(false), 150);
}
function leave(event: PointerEvent) {
  if (event.pointerType === "touch") return;
  clearTimers();
  // The gap between the two panels must not close a submenu in transit.
  closeTimer = setTimeout(() => {
    if (!keyboardNavigation || !surface.value?.el?.contains(document.activeElement)) close();
  }, 200);
}
function trackPointer(event: PointerEvent) {
  if (event.pointerType !== "touch") keyboardNavigation = false;
}
function enter(event: PointerEvent) {
  if (event.pointerType !== "touch") clearTimers();
}
function onTriggerKey(event: KeyboardEvent) {
  if (event.key !== "ArrowRight") return;
  event.stopPropagation();
  if (event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (!event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey)
    void show();
}
function onFocus(event: FocusEvent) {
  const element = event.target;
  if (element instanceof Node && element !== trigger.value && !surface.value?.el?.contains(element))
    close();
}
watch(
  open,
  (value) => {
    if (value) document.addEventListener("focusin", onFocus);
    else document.removeEventListener("focusin", onFocus);
  },
  { flush: "sync" },
);
watch(() => [props.actions, props.disabled], close, { flush: "sync" });
onBeforeUnmount(() => {
  disposed = true;
  clearTimers();
  document.removeEventListener("focusin", onFocus);
});
</script>

<template>
  <button
    ref="trigger"
    type="button"
    role="menuitem"
    aria-haspopup="menu"
    :aria-expanded="open"
    :aria-controls="open ? id : undefined"
    :disabled="disabled"
    class="flex w-full items-center justify-between gap-3 rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
    @click="show()"
    @keydown="onTriggerKey"
    @pointerenter="hover"
    @pointerleave="leave"
    @blur="!open && clearTimers()"
  >
    <span>{{ t("log.graphFollowConnections", { count: actions.length }) }}</span>
    <span aria-hidden="true">›</span>
  </button>
  <ContextMenuSurface
    ref="surface"
    :open="open"
    :submenu-anchor="trigger"
    :focus-on-open="focusOnOpen"
    :anchor-x="0"
    :anchor-y="0"
    :width="280"
    :estimated-height="actions.reduce((height, action) => height + (action.subject ? 48 : 32), 8)"
    min-width-class="min-w-0"
    :label="t('log.graphFollowConnections', { count: actions.length })"
    :panel-id="id"
    :resolve-return-focus="() => trigger"
    @close="close"
    @pointerenter="enter"
    @pointerleave="leave"
  >
    <button
      v-for="action in actions"
      :key="`${action.jump.direction}:${action.jump.lane}`"
      type="button"
      role="menuitem"
      :disabled="disabled"
      :title="action.title"
      class="block w-full truncate rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
      @keydown.capture="keyboardNavigation = true"
      @pointermove="trackPointer"
      @click="emit('select', action)"
    >
      <span class="block truncate">{{ action.label }}</span>
      <span v-if="action.subject" class="block truncate text-xs text-muted-foreground">{{ action.subject }}</span>
    </button>
  </ContextMenuSurface>
</template>
