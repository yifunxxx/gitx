import { expect, it } from "vitest";
import { inlineChanges, inlineLimit } from "./mergeWords";

function changes(s: string, ...others: string[]) {
  return inlineChanges(s, others).map(({ from, to }) => s.slice(from, to));
}

it("aligns adjacent import changes with the same separator convention", () => {
  const base = "  A, B,\n  X, Y,\n";
  const left = "  A, STATUS, B,\n  X, Y,\n";
  const right = "  A, B,\n  X, stripColorAlpha, Y,\n";
  expect(changes(left, base)).toEqual(["STATUS,"]);
  expect(changes(right, base)).toEqual(["stripColorAlpha,"]);
  expect(changes(base, left, right)).toEqual([]);
});
it("anchors repeated identifiers to their surrounding words", () => {
  expect(changes("fn(key, itemA, key, itemB)", "fn(key, itemA, key, itemC)")).toEqual(["itemB"]);
  expect(changes("a === b", "a == b")).toEqual(["="]);
  expect(changes("  x", " x")).toEqual([" "]);
});
it("keeps Unicode offsets and identifiers intact", () => {
  expect(changes("🚚订单已发货，priceCNY", "🚚订单未发货，priceUSD")).toEqual(["已", "priceCNY"]);
  expect(changes("🟡 状态", "🟢 状态")).toEqual(["🟡"]);
});
it("unions overlapping edits without swallowing intervening common text", () => {
  expect(changes("one two three", "first two three", "third two last")).toEqual(["one", "three"]);
});
it("handles absent sides and falls back to line colors on oversized blocks", () => {
  expect(changes("", "x")).toEqual([]);
  expect(changes("x\n", "")).toEqual(["x"]);
  expect(changes("x".repeat(inlineLimit + 1), "y")).toEqual([]);
  expect(changes("x", "y".repeat(inlineLimit + 1))).toEqual([]);
});
