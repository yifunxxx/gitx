import { RangeSet, Text } from "@codemirror/state";
import { afterEach, expect, it, vi } from "vitest";
import { ViewportSyntax } from "./lightweightHighlight";

afterEach(() => {
  vi.restoreAllMocks();
});

it("reads only newly visible lines and drops lines that leave the viewport", () => {
  const doc = Text.of(Array.from({ length: 100 }, (_, i) => `const row${i} = ${i};`));
  const range = (first: number, last: number) => [{ from: doc.line(first).from, to: doc.line(last).to }];
  const start = range(10, 19);
  const next = range(12, 21);
  const far = range(80, 89);
  const syntax = new ViewportSyntax("ts");
  const read = vi.spyOn(doc, "line");
  syntax.decorations(doc, start);
  read.mockClear();
  expect(syntax.decorations(doc, next).size).toBe(20);
  expect(read.mock.calls.flat()).toEqual([20, 21]);
  syntax.decorations(doc, far);
  read.mockClear();
  syntax.decorations(doc, start);
  expect(read).toHaveBeenCalledTimes(10);
});

it("invalidates visible lines after a distant edit changes their lexical state", () => {
  const doc = Text.of(["/*", ...Array<string>(100).fill("const n = 1;"), "*/"]);
  const syntax = new ViewportSyntax("ts");
  const range = [{ from: doc.line(50).from, to: doc.line(50).to }];
  const inside = syntax.decorations(doc, range);
  const edited = doc.replace(0, 2, Text.of(["//"]));
  const outside = syntax.decorations(edited, range);
  expect(inside.iter().value?.spec.class).toBe("cm-tok-comment");
  expect(outside.iter().value?.spec.class).toBe("cm-tok-keyword");
  expect(RangeSet.eq([syntax.decorations(doc, range)], [inside])).toBe(true);
});
