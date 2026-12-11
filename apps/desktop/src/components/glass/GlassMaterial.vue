<script lang="ts">
import { defineAsyncComponent } from "vue";
// All surfaces share one lazy component and one pending module load.
const Layer = defineAsyncComponent(() => import("./upstream/GlassLayer.vue").then(module => module.default));
</script>

<script setup lang="ts">
import { computed } from "vue";
import { useGlassTheme } from "./theme";
import type { GlassOptics } from "./upstream/layer";

const props = withDefaults(defineProps<{
  kind?: "control" | "surface" | "dialog" | "toolbar" | "tab";
  material?: "clear" | "tinted";
  active?: boolean;
  pull?: boolean;
}>(), { kind: "control", material: "clear", active: true, pull: true });
// Native button/menu semantics remain with the existing component. Only its visual layer is lazy loaded.
const { enabled, dark } = useGlassTheme();
const interactive = computed(() => props.kind === "control" || props.kind === "tab");
const tint = computed(() => props.kind === "dialog" ? 0.86 : interactive.value ? 0.6 : 0.62);
const optics = computed<GlassOptics>(() => ({
  tintColor: dark.value ? "#20232b" : "#ffffff",
  bendMode: "bezel", borderColor: "#ffffff", borderAlpha: dark.value ? 0.45 : 0.32,
  borderWidth: 0.95, outlineColor: "#000000", outlineAlpha: dark.value ? 0.17 : 0,
  outlineWidth: 0.1, frostMix: 1, frostEdge: 1, saturation: 1.5,
  refraction: 2.15, bendDepth: 0.34, dispersion: 0.32, rimShine: 0.74,
  rim: 0.85, inner: 0.55, mirror: 1.15, cursorLight: interactive.value,
  shadow: interactive.value ? 0.5 : 0.3,
  dark: { tintColor: "#20232b", tint: props.kind === "dialog" ? 0.88 : 0.64, borderColor: "#ffffff", borderAlpha: 0.45, outlineAlpha: 0.17 },
}));
</script>

<template>
  <Layer v-if="enabled && active" :material="material" :tint="tint" :blur="interactive ? 0 : 3"
    :swell="interactive" :pull="interactive && pull" :optics="optics" :live="false" />
</template>
