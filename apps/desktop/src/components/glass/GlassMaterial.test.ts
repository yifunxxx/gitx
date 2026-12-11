import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, nextTick } from "vue";
import { createPinia, setActivePinia } from "pinia";
import { provideGlassTheme } from "./theme";
import GlassMaterial from "./GlassMaterial.vue";
import Button from "@/components/ui/button/Button.vue";
import { useSettingsStore } from "@/stores/settingsStore";

const backend = vi.hoisted(() => ({ settingsGet: vi.fn(), settingsSet: vi.fn() }));
vi.mock("@/lib/backend", () => ({ getBackend: () => backend }));
vi.mock("./upstream/GlassLayer.vue", () => ({ default: defineComponent({
  name: "TestOpticalLayer",
  props: ["material", "tint", "blur", "swell", "pull", "optics", "live"],
  setup: props => () => h("canvas", { "aria-hidden": "true", "data-test-glass": JSON.stringify(props) }),
}) }));
let wrapper: VueWrapper | undefined;
let store: ReturnType<typeof useSettingsStore>;
let preferences: Map<string, { matches: boolean; listeners: Set<() => void> }>;
let scope: ReturnType<typeof createPinia>;
const settle = async () => { await new Promise(resolve => setTimeout(resolve, 0)); await flushPromises(); await nextTick(); };
function media(query: string, matches: boolean) {
  const preference = preferences.get(query)!;
  preference.matches = matches;
  preference.listeners.forEach(listener => listener());
}
function setup(content = () => h(Button, {}, () => "Run")) {
  wrapper = mount(defineComponent({ setup() { provideGlassTheme(); return content; } }), { attachTo: document.body, global: { plugins: [scope] } });
  return wrapper;
}
beforeEach(async () => {
  preferences = new Map();
  vi.stubGlobal("matchMedia", (query: string) => {
    if (!preferences.has(query)) preferences.set(query, { matches: false, listeners: new Set() });
    const preference = preferences.get(query)!;
    return { get matches() { return preference.matches; }, addEventListener: (_: string, callback: () => void) => preference.listeners.add(callback), removeEventListener: (_: string, callback: () => void) => preference.listeners.delete(callback) };
  });
  scope = createPinia(); setActivePinia(scope); store = useSettingsStore();
  backend.settingsGet.mockResolvedValue({ ...store.emptySettings(), appearance: { theme: "light", palette: "pearl", cornerStyle: "small" } });
  backend.settingsSet.mockImplementation(async value => value);
  await store.load();
});
afterEach(() => { wrapper?.unmount(); wrapper = undefined; store.$dispose(); document.body.innerHTML = ""; document.documentElement.removeAttribute("data-theme"); document.documentElement.classList.remove("dark"); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("mounts the optical layer only for the currently applied glass appearance, including preview cancellation", async () => {
  setup(); await settle(); expect(wrapper!.find("canvas").exists()).toBe(false);
  const preview = store.beginAppearancePreview({ ...store.emptySettings(), appearance: { theme: "liquid-glass-light", palette: "pearl", cornerStyle: "small" } });
  await settle(); expect(wrapper!.findAll("canvas")).toHaveLength(1);
  preview.end(); await settle(); expect(wrapper!.find("canvas").exists()).toBe(false);
});

it("shares one component across light and dark, choosing an explicit readable tint even under a dark modal overlay", async () => {
  setup(() => h("div", { style: "background:rgba(0,0,0,.5)" }, [h(GlassMaterial, { kind: "dialog" })]));
  await store.setTheme("liquid-glass-light"); await settle();
  expect(wrapper!.findAll("canvas")).toHaveLength(1);
  const child = wrapper!.findComponent({ name: "TestOpticalLayer" });
  expect(child.props("optics")).toMatchObject({ tintColor: "#ffffff" });
  await store.setTheme("liquid-glass-dark"); await settle();
  expect(child.props("optics")).toMatchObject({ tintColor: "#20232b" });
  expect(wrapper!.findAll("canvas")).toHaveLength(1);
});

it("keeps buttons usable, disables actions normally and never gives text links an optical layer", async () => {
  const click = vi.fn();
  setup(() => h("div", [h(Button, { onClick: click }, () => "Run"), h(Button, { disabled: true }, () => "Disabled"), h(Button, { variant: "link" }, () => "Link")]));
  await store.setTheme("liquid-glass-light"); await settle();
  const buttons = wrapper!.findAll("button");
  await buttons[0]!.trigger("click"); expect(click).toHaveBeenCalledOnce();
  expect(buttons[1]!.attributes("disabled")).toBeDefined();
  expect(buttons[2]!.find("canvas").exists()).toBe(false);
  expect(buttons[0]!.attributes("type")).toBe("button");
});

it.each(["(prefers-reduced-transparency: reduce)", "(forced-colors: active)"])("uses a CSS surface and removes graphics when %s changes", async query => {
  setup(); await store.setTheme("liquid-glass-light"); await settle();
  expect(wrapper!.find("canvas").exists()).toBe(true);
  media(query, true); await settle(); expect(wrapper!.find("canvas").exists()).toBe(false);
  media(query, false); await settle(); expect(wrapper!.findAll("canvas")).toHaveLength(1);
  wrapper!.unmount(); wrapper = undefined;
  expect(preferences.get(query)!.listeners.size).toBe(0);
});

it("keeps the live background opt-in off and limits drag stretch to interactive controls", async () => {
  setup(() => h("div", [h(GlassMaterial, { kind: "dialog" }), h(GlassMaterial, { kind: "control" }), h(GlassMaterial, { kind: "tab", pull: false })]));
  await store.setTheme("liquid-glass-light"); await settle();
  await vi.waitFor(() => expect(wrapper!.findAll("canvas")).toHaveLength(3));
  const layers = wrapper!.findAll("canvas").map(layer => JSON.parse(layer.attributes("data-test-glass")!));
  expect(layers.map(layer => layer.live)).toEqual([false, false, false]);
  expect(layers.map(layer => layer.swell)).toEqual([false, true, true]);
  expect(layers.map(layer => layer.pull)).toEqual([false, true, false]);
});

it("restores the saved glass appearance after a standard preview ends", async () => {
  setup(); await store.setTheme("liquid-glass-dark"); await settle();
  const preview = store.beginAppearancePreview({ ...store.emptySettings(), appearance: { theme: "light", palette: "pearl", cornerStyle: "small" } });
  await settle(); expect(wrapper!.find("canvas").exists()).toBe(false);
  preview.end(); await settle(); expect(wrapper!.findAll("canvas")).toHaveLength(1);
  expect(document.documentElement.classList.contains("dark")).toBe(true);
});
