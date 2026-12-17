import { expect, it } from "vitest";
import type { DiffFileResult, DiffHunk } from "@/lib/backend";
import { stagingLineParts, stagingModel, stagingRows } from "./stagingRows";

function pair(leftText: string | null, rightText: string | null, hunk?: Omit<DiffHunk, "index" | "header">): DiffFileResult {
  return { path: "file.txt", leftLabel: "A", rightLabel: "B", leftText, rightText,
    binary: false, tooLarge: false, hunks: hunk ? [{ index: 0, header: "", ...hunk }] : [], encoding: "utf-8", eolMismatch: false };
}

it("aligns both changed pairs on the same staged line, despite opposite insertions", () => {
  const rows = stagingRows({
    headToIndex: pair("old only\nkeep\nvalue = cat\nend\n", "keep\nvalue = bat\nend\n", {
      oldStart: 1, newStart: 1, oldLines: 4, newLines: 3, lines: ["-old only", " keep", "-value = cat", "+value = bat", " end"],
    }),
    indexToLocal: pair("keep\nvalue = bat\nend\n", "keep\nvalue = bet\nend\nlocal only\n", {
      oldStart: 1, newStart: 1, oldLines: 3, newLines: 4, lines: [" keep", "-value = bat", "+value = bet", " end", "+local only"],
    }),
  });
  expect(rows.map(row => row.map(cell => cell?.number ?? null))).toEqual([[1, null, null], [2, 1, 1], [3, 2, 2], [4, 3, 3], [null, null, 4]]);
  const middle = rows[2]![1]!;
  expect(middle).toMatchObject({ text: "value = bat", added: true, removed: true });
  expect(stagingLineParts(middle)).toEqual([{ text: "value = ", marked: false }, { text: "ba", marked: true }, { text: "t", marked: false }]);
});

it("renders a missing index or HEAD without inventing rows for the missing version", () => {
  const inserted = { oldStart: 0, newStart: 1, oldLines: 0, newLines: 1, lines: ["+one"] };
  const deleted = { oldStart: 1, newStart: 0, oldLines: 1, newLines: 0, lines: ["-one"] };
  expect(stagingRows({ headToIndex: pair(null, null), indexToLocal: pair(null, "one", inserted) })[0]?.map(cell => cell?.text ?? null)).toEqual([null, null, "one"]);
  expect(stagingRows({ headToIndex: pair("one", null, deleted), indexToLocal: pair(null, null) })[0]?.map(cell => cell?.text ?? null)).toEqual(["one", null, null]);
  expect(stagingRows({ headToIndex: pair(null, "one", inserted), indexToLocal: pair("one", "one") })[0]?.map(cell => cell?.text ?? null)).toEqual([null, "one", "one"]);
});

it("places separate block arrows inside one contextual hunk, including gap rows", () => {
  const head = "first-head\nkeep\nsecond-head\n";
  const index = "first-index\nkeep\nsecond-index\n";
  const local = "first-index\nkeep\nadded\nsecond-index\n";
  const model = stagingModel({
    headToIndex: pair(head, index, {
      oldStart: 1, newStart: 1, oldLines: 3, newLines: 3,
      lines: ["-first-head", "+first-index", " keep", "-second-head", "+second-index"],
    }),
    indexToLocal: pair(index, local, {
      oldStart: 1, newStart: 1, oldLines: 3, newLines: 4,
      lines: [" first-index", " keep", "+added", " second-index"],
    }),
  });
  expect(model.anchors).toEqual([
    { row: 0, block: 0, pair: "head" },
    { row: 2, block: 0, pair: "local" },
    { row: 3, block: 1, pair: "head" },
  ]);
});
