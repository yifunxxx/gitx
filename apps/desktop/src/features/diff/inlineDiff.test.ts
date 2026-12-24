import { describe, expect, it } from "vitest";
import { charRanges, computeSideInlineRanges, computeUnifiedInlineRanges } from "./inlineDiff";
import type { DiffHunk } from "@/lib/backend";

describe("charRanges", () => {
  it("marks the differing middle", () => {
    const r = charRanges("hello world", "hello there");
    expect(r.left.length).toBeGreaterThan(0);
    expect(r.right.length).toBeGreaterThan(0);
    expect(r.left[0]!.from).toBeGreaterThan(0);
  });

  it("returns empty for identical strings", () => {
    expect(charRanges("abc", "abc")).toEqual({ left: [], right: [] });
  });

  it("retains common identifiers in long token sequences", () => {
      const oldText = Array.from({ length: 400 }, (_, i) => `tok${i}`).join(" ");
    const newText = Array.from({ length: 400 }, (_, i) => `tok${i + 1}`).join(" ");
    const r = charRanges(oldText, newText);
    expect(r.left.map(s => oldText.slice(s.from, s.to))).toEqual(["tok0"]);
    expect(r.right.map(s => newText.slice(s.from, s.to))).toEqual(["tok400"]);
  });
});

describe("computeSideInlineRanges", () => {
  it("pairs delete/insert lines inside a hunk", () => {
    const hunks: DiffHunk[] = [
      {
        index: 0,
        header: "@@ -1,1 +1,1 @@",
        oldStart: 1,
        oldLines: 1,
        newStart: 1,
        newLines: 1,
        lines: ["-foo bar", "+foo baz"],
      },
    ];
    const { left, right } = computeSideInlineRanges(hunks);
    expect(left.get(1)?.length).toBeGreaterThan(0);
    expect(right.get(1)?.length).toBeGreaterThan(0);
  });
});

it("keeps separated adds and deletes as line-only changes", () => {
  const h = { index: 0, header: "", oldStart: 1, newStart: 1, oldLines: 2, newLines: 2, lines: ["-old", " context", "+new"] };
  expect(computeSideInlineRanges([h])).toEqual({ left: new Map(), right: new Map() });
});

it("retains matching text across a line split and highlights disjoint character edits", () => {
  const h = { index: 0, header: "", oldStart: 1, newStart: 1, oldLines: 1, newLines: 2, lines: ["-one X middle Y", "+one x", "+middle y"] };
  const { left, right } = computeSideInlineRanges([h]);
  expect(left.get(1)).toEqual([{from: 4, to: 5}, {from: 13, to: 14}]);
  expect(right.get(1)).toEqual([{from: 4, to: 5}]);
  expect(right.get(2)).toEqual([{from: 7, to: 8}]);
  expect(charRanges("A😀B", "A🙂B")).toEqual({left:[{from:1,to:3}], right:[{from:1,to:3}]});
});

it("keeps identifiers whole and projects both views from the same alignment", () => {
  const h = { index: 0, header: "", oldStart: 7, newStart: 9, oldLines: 1, newLines: 1,
    lines: ["-let priceCNY = 10", "+let priceUSD = 12"] };
  const side = computeSideInlineRanges([h]);
  const unified = computeUnifiedInlineRanges([h]);
  const spans = [{ from: 4, to: 12 }, { from: 15, to: 17 }];
  expect(side.left.get(7)).toEqual(spans);
  expect(side.right.get(9)).toEqual(spans);
  const shifted = spans.map(({from,to}) => ({from:from+1,to:to+1}));
  expect(unified.get(2)).toEqual(shifted);
  expect(unified.get(3)).toEqual(shifted);
});

it("matches repeated imports, Chinese characters and operators independently", () => {
  const a = "fn(id, x, id) === '已发货'";
  const b = "fn(id, x, id, extra) == '未发货'";
  const { left, right } = charRanges(a,b);
  expect(left.map(r=>a.slice(r.from,r.to))).toEqual(["=","已"]);
  expect(right.map(r=>b.slice(r.from,r.to))).toEqual([", extra","未"]);
});
