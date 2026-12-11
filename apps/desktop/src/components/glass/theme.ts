import { computed, inject, onMounted, onScopeDispose, provide, ref, type InjectionKey, type Ref } from "vue";

type GlassTheme = { enabled: Readonly<Ref<boolean>>; dark: Readonly<Ref<boolean>> };
const key: InjectionKey<GlassTheme> = Symbol("gitx-glass-theme");
const fallback: GlassTheme = { enabled: ref(false), dark: ref(false) };

// Observe the applied appearance, including previews, cancellations and system changes.
// One observer per app; controls never watch or scan the document themselves.
export function provideGlassTheme() {
  const active = ref(false);
  const dark = ref(false);
  const reducedTransparency = window.matchMedia("(prefers-reduced-transparency: reduce)");
  const forcedColors = window.matchMedia("(forced-colors: active)");
  const allowed = ref(false);
  const sync = () => {
    active.value = document.documentElement.dataset.theme === "liquid-glass";
    dark.value = document.documentElement.classList.contains("dark");
    allowed.value = !reducedTransparency.matches && !forcedColors.matches;
  };
  const observer = new MutationObserver(sync);
  onMounted(() => {
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    reducedTransparency.addEventListener("change", sync);
    forcedColors.addEventListener("change", sync);
    sync();
  });
  onScopeDispose(() => {
    observer.disconnect();
    reducedTransparency.removeEventListener("change", sync);
    forcedColors.removeEventListener("change", sync);
  });
  const theme: GlassTheme = { enabled: computed(() => active.value && allowed.value), dark };
  provide(key, theme);
  return theme;
}

export function useGlassTheme() {
  return inject(key, fallback);
}
