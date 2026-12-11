import { afterEach, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, nextTick } from "vue";
import GlassLayer from "./upstream/GlassLayer.vue";
import type { GlassEngine } from "./upstream/engine";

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
