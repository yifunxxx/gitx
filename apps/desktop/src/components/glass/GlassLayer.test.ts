import { afterEach, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, nextTick } from "vue";
import GlassLayer from "./upstream/GlassLayer.vue";
import type { GlassEngine, GlassView } from "./upstream/engine";

const pending = vi.hoisted(() => ({ prepare: vi.fn() }));
vi.mock("./upstream/engine", async importOriginal => ({
  ...await importOriginal<typeof import("./upstream/engine")>(),
  prepareGlassEngine: pending.prepare,
}));
afterEach(() => { vi.restoreAllMocks(); });

it("releases an engine acquired after the surface was removed during compilation", async () => {
  let resolve!: (engine: GlassEngine) => void;
  pending.prepare.mockReturnValue(new Promise<GlassEngine>(done => { resolve = done; }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
  const wrapper = mount(defineComponent({ setup: () => () => h("button", [h(GlassLayer)]) }));
  await nextTick(); expect(pending.prepare).toHaveBeenCalledOnce();
  wrapper.unmount();
  const release = vi.fn(), add = vi.fn();
  resolve({ release, add } as unknown as GlassEngine);
  await flushPromises();
  expect(release).toHaveBeenCalledOnce(); expect(add).not.toHaveBeenCalled();
});

it("keeps hover and engine ownership on the button when the canvas is inside a paint frame", async () => {
  const engine = { release: vi.fn(), add: vi.fn(), remove: vi.fn(), wake: vi.fn() };
  pending.prepare.mockResolvedValue(engine);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ clearRect: vi.fn() } as unknown as CanvasRenderingContext2D);
  const wrapper = mount(defineComponent({ setup: () => () => h("button", [h(GlassLayer)]) }));
  await flushPromises();
  const view = engine.add.mock.calls[0]![0] as GlassView;
  expect(view.host).toBe(wrapper.element);
  expect(view.canvas.parentElement).toBe(wrapper.find("[data-glass-frame]").element);
  expect(wrapper.attributes("data-glass-host")).toBeDefined();
  await wrapper.trigger("pointerenter", { pointerType: "mouse" });
  view.step(0.016, false);
  expect(view.grow).toBeGreaterThan(1);
  wrapper.unmount();
  expect(engine.remove).toHaveBeenCalledWith(view);
  expect(view.host!.hasAttribute("data-glass-host")).toBe(false);
});
