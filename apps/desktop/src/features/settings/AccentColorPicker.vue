<script setup lang="ts">
import { accentColors } from "@/lib/appearance";
import { Check, Palette } from "@lucide/vue";
import { useI18n } from "vue-i18n";

const props = defineProps<{ id: string; labelId: string; modelValue: string }>();
const emit = defineEmits<{ "update:modelValue": [color: string] }>();
const { t } = useI18n();
const presets = [
  { name: "theme", color: "" },
  { name: "blue", color: "#3871e1" },
  { name: "teal", color: "#24a394" },
  { name: "purple", color: "#955ae0" },
  { name: "orange", color: "#e08855" },
].map(preset => ({
  ...preset,
  style: preset.color ? {
    backgroundColor: preset.color,
    color: `rgb(${accentColors(preset.color, false)!["--primary-foreground"]})`,
  } : undefined,
}));
function change(event: Event) {
  const color = (event.target as HTMLInputElement).value;
  if (/^#[0-9a-f]{6}$/i.test(color)) emit("update:modelValue", color.toLowerCase());
}
</script>

<template>
  <div role="group" :aria-labelledby="labelId" class="flex min-h-8 flex-wrap items-center gap-1.5">
    <button v-for="preset in presets" :key="preset.name" type="button" :data-accent="preset.name"
      class="accent-swatch" :style="preset.style"
      :title="t(`settings.accentColor.${preset.name}`)" :aria-label="t(`settings.accentColor.${preset.name}`)"
      :aria-pressed="props.modelValue.toLowerCase() === preset.color"
      @click="emit('update:modelValue', preset.color)">
      <Check v-if="props.modelValue.toLowerCase() === preset.color" class="size-3.5 swatch-check" aria-hidden="true" />
      <Palette v-else-if="!preset.color" class="size-3.5" aria-hidden="true" />
    </button>
    <input :id="id" type="color" class="accent-swatch custom-swatch"
      :aria-label="t('settings.accentColor.custom')" :title="t('settings.accentColor.custom')"
      :value="/^#[0-9a-f]{6}$/i.test(props.modelValue) ? props.modelValue : '#3871e1'"
      @input="change" @change="change" />
  </div>
</template>

<style scoped>
.accent-swatch {
  display: inline-grid;
  place-items: center;
  width: 25px;
  height: 25px;
  border: 1px solid rgb(var(--border));
  border-radius: 6px;
  cursor: pointer;
}
.accent-swatch[aria-pressed="true"] { outline: 1px solid rgb(var(--foreground)); outline-offset: 1px; }
.accent-swatch:focus-visible { outline: 2px solid rgb(var(--foreground)); outline-offset: 2px; }
.swatch-check { color: inherit; }
.custom-swatch { padding: 1px; }
.custom-swatch::-webkit-color-swatch-wrapper { padding: 2px; }
.custom-swatch::-webkit-color-swatch { border: 0; border-radius: 3px; }
</style>
