import { describe, expect, it, vi } from "vitest";
import { Text } from "@codemirror/state";
import { extractWordAt } from "./lightweightHighlight";

describe("bounded caret word extraction", () => {
  it.each([0, 60, 120])("keeps the complete 120-character word at offset %i", (offset) => {
    const word = "中文_name$9".repeat(14).slice(0, 120);
    const doc = Text.of(["previous line", ` ${word} ; tail`]);
    const from = doc.line(2).from + 1;
    expect(extractWordAt(doc, from + offset)).toEqual({ from, to: from + 120, word });
  });

  it.each([0, 1, 60, 120, 121])("rejects the entire 121-character word at offset %i", (offset) => {
    const doc = Text.of(["x".repeat(121)]);
    expect(extractWordAt(doc, offset)).toBeNull();
  });

  it.each([0, 4 * 1024 * 1024, 8 * 1024 * 1024])(
    "rejects an 8 MiB word at offset %i within a fixed character-check budget",
    (offset) => {
      const doc = Text.of(["x".repeat(8 * 1024 * 1024)]);
      const original = RegExp.prototype.test;
      let checks = 0;
      const spy = vi.spyOn(RegExp.prototype, "test").mockImplementation(function (this: RegExp, value: string) {
        if (++checks > 1024) throw new Error("word extraction exceeded its bounded scan budget");
        return original.call(this, value);
      });
      let result;
      try {
        result = extractWordAt(doc, offset);
      } finally {
        spy.mockRestore();
      }
      expect(result).toBeNull();
      expect(checks).toBeLessThanOrEqual(1024);
    },
  );

  it("still extracts a short word next to a huge token and never crosses line boundaries", () => {
    const doc = Text.of([`${"x".repeat(8 * 1024 * 1024)} short`, "next", "", "end"]);
    const end = doc.line(1).to;
    expect(extractWordAt(doc, end)).toEqual({ from: end - 5, to: end, word: "short" });
    expect(extractWordAt(doc, doc.line(2).from)?.word).toBe("next");
    expect(extractWordAt(doc, doc.line(3).from)).toBeNull();
    expect(extractWordAt(doc, doc.length)?.word).toBe("end");
  });
});
