import { afterEach, expect, it, vi } from "vitest";
import {
  activeFileDrag,
  currentFileDrag,
  endFileDrag,
  matchesFileDrag,
  startFileDrag,
  validFileDrop,
} from "./fileDrag";

afterEach(() => {
  endFileDrag();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("rejects self, descendant and no-op moves while respecting Windows path case", () => {
  expect(validFileDrop(["src"], "src/child", false, "C:/project")).toBe(false);
  expect(validFileDrop(["src"], "SRC", true, "C:/project")).toBe(false);
  expect(validFileDrop(["src/a"], "src", false, "C:/project")).toBe(false);
  expect(validFileDrop(["src/a"], "target", false, "C:/project")).toBe(true);
  expect(validFileDrop(["src/a"], "", false, "C:/project")).toBe(true);
});
it("accepts only an active drag from this workspace generation", () => {
  activeFileDrag.value = { folder: "C:/p", paths: ["a"], navigation: 1, applied: 1 };
  expect(currentFileDrag("C:/p", 1, 1)?.paths).toEqual(["a"]);
  expect(currentFileDrag("C:/p", 2, 1)).toBeNull();
  expect(currentFileDrag("C:/other", 1, 1)).toBeNull();
  endFileDrag();
  expect(currentFileDrag("C:/p", 1, 1)).toBeNull();
});

it("only accepts this gesture's types when the browser hides dragover data", () => {
  const source = { folder: "C:/p", paths: ["private.txt"], navigation: 1, applied: 1 };
  const transfer = new DataTransfer();
  const start = Object.assign(new DragEvent("dragstart"), { dataTransfer: transfer });
  startFileDrag(start, source);
  const over = Object.assign(new DragEvent("dragover"), {
    dataTransfer: { types: [...transfer.types] },
  });
  expect(matchesFileDrag(over)).toBe(true);
  for (const type of transfer.types) {
    expect(type).not.toContain(source.paths[0]);
    expect(transfer.getData(type)).not.toContain(source.paths[0]);
  }
  endFileDrag();
  expect(matchesFileDrag(over)).toBe(false);
});

it("releases the cancellation check and window listeners on replacement and completion", () => {
  vi.useFakeTimers();
  const listen = vi.spyOn(window, "addEventListener");
  for (let i = 0; i < 10; i++) {
    startFileDrag(Object.assign(new DragEvent("dragstart"), { dataTransfer: new DataTransfer() }), {
      folder: "C:/p",
      paths: ["a"],
      navigation: 1,
      applied: 1,
    });
    expect(vi.getTimerCount()).toBe(1);
  }
  endFileDrag();
  expect(vi.getTimerCount()).toBe(0);
  const listeners = listen.mock.calls.filter(([type]) =>
    ["blur", "pagehide", "pointerdown"].includes(type),
  );
  expect(listeners).toHaveLength(30);
  for (const [, , options] of listeners)
    expect((options as AddEventListenerOptions).signal?.aborted).toBe(true);
});

it("discards an already canceled dragstart without publishing its source", () => {
  const event = Object.assign(new DragEvent("dragstart", { cancelable: true }), {
    dataTransfer: new DataTransfer(),
  });
  event.preventDefault();
  startFileDrag(event, { folder: "C:/p", paths: ["b"], navigation: 1, applied: 1 });
  expect(activeFileDrag.value).toBeNull();
  expect(matchesFileDrag(event)).toBe(false);
});
