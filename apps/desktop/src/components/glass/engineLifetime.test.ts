import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GlassView } from "./upstream/engine";

let gpu: Record<string, ReturnType<typeof vi.fn>>;
let frame: ReturnType<typeof vi.fn>;
let stopped: ReturnType<typeof vi.fn>;
let contextCanvas: HTMLCanvasElement | undefined;
let signals: AbortSignal[];
let disconnect: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.resetModules();
  gpu = {}; signals = [];
  const gl = new Proxy({}, { get(_, field) {
    const name = String(field);
    if (name.toUpperCase() === name) return 1;
    gpu[name] ??= vi.fn(() => name.startsWith("create") ? {} : name === "getProgramParameter" ? true : name === "getExtension" ? { loseContext: gpu.loseContext ??= vi.fn() } : undefined);
    return gpu[name];
  } });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function(this: HTMLCanvasElement, type: string) {
    if (type === "webgl2") { contextCanvas = this; return gl; }
    return {};
  } as typeof HTMLCanvasElement.prototype.getContext);
  frame = vi.fn(() => 23); stopped = vi.fn();
  vi.stubGlobal("requestAnimationFrame", frame); vi.stubGlobal("cancelAnimationFrame", stopped);
  disconnect = vi.fn();
  vi.stubGlobal("MutationObserver", class { observe() {} disconnect() { disconnect(); } });
  const addEventListener = window.addEventListener.bind(window);
  vi.spyOn(window, "addEventListener").mockImplementation(((type: string, listener: EventListener, options?: AddEventListenerOptions) => {
    if (options?.signal) signals.push(options.signal);
    addEventListener(type, listener, options);
  }) as typeof window.addEventListener);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const view = () => ({ canvas: document.createElement("canvas"), ctx: { clearRect: vi.fn() }, lost: vi.fn() }) as unknown as GlassView;

it("shares the renderer and releases GPU resources, frames, observers and listeners after its last surface unmounts", async () => {
  const { getGlassEngine } = await import("./upstream/engine");
  const engine = getGlassEngine()!; const a = view(), b = view();
  expect(engine).not.toBeNull(); expect(getGlassEngine()).toBe(engine);
  engine.add(a); engine.add(b); engine.remove(a); await Promise.resolve();
  expect(gpu.deleteProgram).toBeUndefined(); expect(signals.every(signal => !signal.aborted)).toBe(true);
  engine.remove(b); await Promise.resolve();
  expect(gpu.deleteProgram).toHaveBeenCalledOnce(); expect(gpu.deleteBuffer).toHaveBeenCalledOnce();
  expect(gpu.deleteShader).toHaveBeenCalledTimes(2); expect(gpu.loseContext).toHaveBeenCalledOnce();
  expect(disconnect).toHaveBeenCalledTimes(2); expect(signals.length).toBeGreaterThan(0);
  expect(signals.every(signal => signal.aborted)).toBe(true); expect(stopped).toHaveBeenCalledWith(23);
  expect(contextCanvas!.width).toBe(0);
});

it("keeps the shared engine during a same-tick surface replacement, then recreates it after a real exit", async () => {
  const { getGlassEngine } = await import("./upstream/engine");
  const engine = getGlassEngine()!; const a = view(), b = view();
  engine.add(a); engine.remove(a); engine.add(b); await Promise.resolve();
  expect(getGlassEngine()).toBe(engine); expect(gpu.deleteProgram).toBeUndefined();
  engine.remove(b); await Promise.resolve();
  const fresh = getGlassEngine()!; expect(fresh).not.toBe(engine);
  fresh.add(a); fresh.remove(a); await Promise.resolve();
  expect(gpu.deleteProgram).toHaveBeenCalledTimes(2);
});

it("drops the optical output and global listeners when the graphics context is lost", async () => {
  const { getGlassEngine } = await import("./upstream/engine");
  const engine = getGlassEngine()!; const a = view(); engine.add(a);
  contextCanvas!.dispatchEvent(new Event("webglcontextlost"));
  expect(a.lost).toHaveBeenCalledOnce(); expect(a.ctx.clearRect).toHaveBeenCalled();
  expect(signals.every(signal => signal.aborted)).toBe(true); expect(disconnect).toHaveBeenCalledTimes(2);
  engine.remove(a); await Promise.resolve(); expect(gpu.deleteProgram).toHaveBeenCalledOnce();
});

it("returns CSS fallback without listeners or a render loop when WebGL2 is unavailable", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const { getGlassEngine } = await import("./upstream/engine");
  expect(getGlassEngine()).toBeNull(); expect(getGlassEngine()).toBeNull();
  expect(signals).toHaveLength(0); expect(frame).not.toHaveBeenCalled();
});

it("releases the context and shader objects when program linking fails", async () => {
  gpu.getProgramParameter = vi.fn(() => false);
  gpu.getShaderParameter = vi.fn(() => true);
  const { getGlassEngine } = await import("./upstream/engine");
  expect(getGlassEngine()).toBeNull();
  expect(gpu.deleteProgram).toHaveBeenCalledOnce();
  expect(gpu.deleteShader).toHaveBeenCalledTimes(2);
  expect(gpu.loseContext).toHaveBeenCalledOnce();
  expect(signals).toHaveLength(0); expect(frame).not.toHaveBeenCalled();
});

it("releases the renderer after its last external animation is cancelled", async () => {
  const { getGlassEngine } = await import("./upstream/engine");
  const engine = getGlassEngine()!; const surface = view();
  engine.add(surface); const stop = engine.drive(() => true);
  engine.remove(surface); await Promise.resolve(); expect(gpu.deleteProgram).toBeUndefined();
  stop(); await Promise.resolve(); expect(gpu.deleteProgram).toHaveBeenCalledOnce();
});

it("shares pending compilation and waits asynchronously before querying link status", async () => {
  vi.useFakeTimers();
  const completion = 91; let ready = false;
  gpu.getExtension = vi.fn(name => name === "KHR_parallel_shader_compile" ? { COMPLETION_STATUS_KHR: completion } : { loseContext: gpu.loseContext ??= vi.fn() });
  gpu.getProgramParameter = vi.fn((_, parameter) => parameter === completion ? ready : true);
  const { prepareGlassEngine } = await import("./upstream/engine");
  const pending = prepareGlassEngine(); expect(prepareGlassEngine()).toBe(pending);
  await vi.advanceTimersByTimeAsync(32);
  expect(gpu.useProgram).toBeUndefined();
  expect(gpu.getProgramParameter.mock.calls.every(call => call[1] === completion)).toBe(true);
  ready = true; await vi.advanceTimersByTimeAsync(16);
  const engine = await pending; expect(engine).not.toBeNull();
  engine!.release(); await Promise.resolve(); expect(gpu.deleteProgram).toHaveBeenCalledOnce();
});

it("abandons stalled compilation and retains the CSS fallback", async () => {
  vi.useFakeTimers();
  gpu.getProgramParameter = vi.fn(() => false);
  const { prepareGlassEngine } = await import("./upstream/engine");
  const pending = prepareGlassEngine(); await vi.advanceTimersByTimeAsync(10016);
  expect(await pending).toBeNull(); expect(gpu.loseContext).toHaveBeenCalledOnce();
  expect(signals).toHaveLength(0); expect(frame).not.toHaveBeenCalled();
});
