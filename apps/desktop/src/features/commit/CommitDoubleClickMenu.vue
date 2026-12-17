<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId } from "vue";
import { Check, ChevronRight } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";

defineProps<{ value: boolean | null }>();
const emit = defineEmits<{ select: [value: boolean | null] }>();
const { t } = useI18n();
const id = useId();
const trigger = ref<HTMLButtonElement | null>(null);
const surface = ref<InstanceType<typeof ContextMenuSurface> | null>(null);
const open = ref(false);
const keyboard = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
function cancelTimer() { clearTimeout(timer); }
function close() { cancelTimer(); open.value = false; }
async function show(focus: boolean) {
  cancelTimer();
  keyboard.value = focus;
  open.value = true;
  if (focus) {
    await nextTick();
    if (open.value) surface.value?.focusFirst();
  }
}
function hover(event: PointerEvent) {
  if (event.pointerType === "touch") return;
  cancelTimer();
  if (!open.value) timer = setTimeout(() => void show(false), 120);
}
function leave(event: PointerEvent) {
  if (event.pointerType === "touch") return;
  cancelTimer();
  timer = setTimeout(() => {
    if (!keyboard.value || !surface.value?.el?.contains(document.activeElement)) close();
  }, 200);
}
function enter(event: PointerEvent) { if (event.pointerType !== "touch") cancelTimer(); }
function enterSubmenu(event: KeyboardEvent) {
  if (event.isComposing || event.repeat || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
  event.preventDefault();
  event.stopPropagation();
  void show(true);
}
onBeforeUnmount(cancelTimer);
const options = [
  { value: null, label: "commitTw.followInterface" },
  { value: true, label: "commitTw.openActivationDiff" },
  { value: false, label: "commitTw.openActivationSource" },
];
</script>

<template>
  <button ref="trigger" role="menuitem" type="button" aria-haspopup="menu"
    :aria-expanded="open" :aria-controls="open ? id : undefined"
    class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px]"
    @click="show(true)" @keydown.right="enterSubmenu" @pointerenter="hover" @pointerleave="leave">
    <span class="size-3.5" aria-hidden="true" />{{ t("commitTw.showOnDoubleClick") }}
    <ChevronRight class="ml-auto size-3.5" aria-hidden="true" />
  </button>
  <ContextMenuSurface ref="surface" :open="open" :submenu-anchor="trigger"
    :anchor-x="0" :anchor-y="0" :width="194" :estimated-height="108"
    :focus-on-open="keyboard" :label="t('commitTw.showOnDoubleClick')" :panel-id="id"
    :resolve-return-focus="() => trigger" @close="close" @pointerenter="enter" @pointerleave="leave">
    <template v-for="option in options" :key="option.label">
      <div v-if="option.value === true" role="separator" />
      <button type="button" role="menuitemradio" :aria-checked="value === option.value"
        class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px]"
        @click="emit('select', option.value)">
        <span class="size-3.5"><Check v-if="value === option.value" class="size-3.5" aria-hidden="true" /></span>
        {{ t(option.label) }}
      </button>
    </template>
  </ContextMenuSurface>
</template>
