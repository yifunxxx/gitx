<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId } from "vue";
import { Check, ChevronRight, RotateCcw, SlidersHorizontal } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import {
  blameColors,
  blameColumns,
  blameDisplay,
  resetBlameDisplay,
  setBlameColor,
  toggleBlameColumn,
} from "./blameDisplay";

const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();
const id = useId();
const trigger = ref<HTMLButtonElement | null>(null);
const surface = ref<InstanceType<typeof ContextMenuSurface> | null>(null);
const open = ref(false);
const keyboard = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;

function cancel() {
  clearTimeout(timer);
}
function close() {
  cancel();
  open.value = false;
}
async function show(focus: boolean) {
  cancel();
  if (!trigger.value?.isConnected) return;
  keyboard.value = focus;
  open.value = true;
  if (focus) {
    await nextTick();
    if (open.value) surface.value?.focusFirst();
  }
}
function hover(event: PointerEvent) {
  if (event.pointerType === "touch") return;
  cancel();
  if (!open.value) timer = setTimeout(() => void show(false), 120);
}
function leave(event: PointerEvent) {
  if (event.pointerType === "touch") return;
  cancel();
  timer = setTimeout(() => {
    if (!surface.value?.el?.contains(document.activeElement)) close();
  }, 200);
}
onBeforeUnmount(cancel);
</script>

<template>
  <button
    ref="trigger"
    type="button"
    role="menuitem"
    aria-haspopup="menu"
    data-blame-action="appearance"
    :aria-expanded="open"
    :aria-controls="open ? id : undefined"
    @pointerenter="hover"
    @pointerleave="leave"
    @click="show(true)"
  >
    <SlidersHorizontal />{{ t("blame.appearance") }}<ChevronRight aria-hidden="true" />
  </button>
  <ContextMenuSurface
    ref="surface"
    :open="open"
    :panel-id="id"
    :submenu-anchor="trigger"
    :anchor-x="0"
    :anchor-y="0"
    :width="198"
    :estimated-height="240"
    :focus-on-open="keyboard"
    :label="t('blame.appearance')"
    :resolve-return-focus="() => trigger"
    @close="close"
    @pointerenter="cancel"
    @pointerleave="leave"
  >
    <div role="group" :aria-label="t('blame.columns')">
      <div aria-hidden="true" class="px-2 py-1 text-xs text-muted-foreground">
        {{ t("blame.columns") }}
      </div>
      <button
        v-for="column in blameColumns"
        :key="column"
        type="button"
        role="menuitemcheckbox"
        :aria-checked="blameDisplay.columns.includes(column)"
        :disabled="blameDisplay.columns.length === 1 && blameDisplay.columns[0] === column"
        :data-blame-action="'column-' + column"
        @click="
          toggleBlameColumn(column);
          emit('close');
        "
      >
        <Check :class="{ invisible: !blameDisplay.columns.includes(column) }" />
        {{ t(`blame.column.${column}`) }}
      </button>
    </div>
    <div role="separator" />
    <div role="group" :aria-label="t('blame.colors')">
      <div aria-hidden="true" class="px-2 py-1 text-xs text-muted-foreground">
        {{ t("blame.colors") }}
      </div>
      <button
        v-for="color in blameColors"
        :key="color"
        type="button"
        role="menuitemradio"
        :aria-checked="blameDisplay.color === color"
        :data-blame-action="'color-' + color"
        @click="
          setBlameColor(color);
          emit('close');
        "
      >
        <Check :class="{ invisible: blameDisplay.color !== color }" />
        {{ t(`blame.color.${color}`) }}
      </button>
    </div>
    <div role="separator" />
    <button
      type="button"
      role="menuitem"
      data-blame-action="reset"
      @click="
        resetBlameDisplay();
        emit('close');
      "
    >
      <RotateCcw />{{ t("blame.reset") }}
    </button>
  </ContextMenuSurface>
</template>
