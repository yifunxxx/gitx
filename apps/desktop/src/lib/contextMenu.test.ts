import { afterEach, describe, expect, it, vi } from "vitest";
import { placeContextMenu, refineMenuPlacement } from "./contextMenu";

describe("placeContextMenu", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("flips above the cursor when space below is tight", () => {
    vi.stubGlobal("window", { innerWidth: 800, innerHeight: 400 });
    const p = placeContextMenu(100, 360, { width: 240, estimatedHeight: 300, margin: 10 });
    expect(p.y + p.maxHeight).toBeLessThanOrEqual(400 - 10);
    expect(p.y).toBeLessThan(360);
    expect(p.maxHeight).toBeGreaterThanOrEqual(120);
  });

  it("clamps horizontally near the right edge", () => {
    vi.stubGlobal("window", { innerWidth: 500, innerHeight: 600 });
    const p = placeContextMenu(480, 40, { width: 240, estimatedHeight: 200, margin: 10 });
    expect(p.x + 240).toBeLessThanOrEqual(500 - 10);
    expect(p.x).toBeGreaterThanOrEqual(10);
  });

  it("keeps maxHeight within the viewport and scrolls when taller than both sides", () => {
    vi.stubGlobal("window", { innerWidth: 1000, innerHeight: 500 });
    const p = placeContextMenu(20, 20, { width: 200, estimatedHeight: 800, margin: 10 });
    expect(p.maxHeight).toBeLessThanOrEqual(500 - 20);
    expect(p.y + p.maxHeight).toBeLessThanOrEqual(500 - 10);
  });

  it("keeps an anchored picker below its trigger and caps it to the remaining room", () => {
    vi.stubGlobal("window", { innerWidth: 1000, innerHeight: 600 });
    const p = placeContextMenu(200, 440, { width: 360, estimatedHeight: 416, preferBelow: true });
    expect(p.y).toBe(440);
    expect(p.maxHeight).toBe(150);
    expect(p.y + p.maxHeight).toBe(590);
  });

  it("opens below when the menu fits under the cursor", () => {
    vi.stubGlobal("window", { innerWidth: 1000, innerHeight: 800 });
    const p = placeContextMenu(40, 100, { width: 200, estimatedHeight: 200, margin: 10 });
    expect(p.y).toBe(100);
    expect(p.maxHeight).toBe(200);
  });

  it("keeps a short menu visible when its old anchor is outside a resized viewport", () => {
    vi.stubGlobal("window", { innerWidth: 900, innerHeight: 600 });
    const p = placeContextMenu(1200, 780, { width: 240, estimatedHeight: 96 });
    expect(p.x + 240).toBeLessThanOrEqual(890);
    expect(p.y).toBeGreaterThanOrEqual(10);
    expect(p.y + p.maxHeight).toBeLessThanOrEqual(590);
    expect(p.maxHeight).toBe(96);
  });

  it("includes the menu border in its natural height before choosing a side", () => {
    vi.stubGlobal("window", { innerWidth: 800, innerHeight: 400 });
    const panel = document.createElement("div");
    panel.style.maxHeight = "120px";
    Object.defineProperties(panel, {
      scrollHeight: { value: 92 }, clientHeight: { value: 92 },
      offsetHeight: { value: 94 }, offsetWidth: { value: 194 }, scrollWidth: { value: 192 },
    });
    const placement = refineMenuPlacement(panel, 20, 297);
    expect(placement.maxHeight).toBe(94);
    expect(placement.y).toBe(203);
    expect(panel.style.maxHeight).toBe("120px");
  });
});
