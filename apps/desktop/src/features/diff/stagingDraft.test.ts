import { expect, it } from "vitest";
import type { DiffFileResult } from "@/lib/backend/bindings";
import { stagingDraft } from "./stagingDraft";
import { stagingModel } from "./stagingRows";

function pair(leftText: string | null, rightText: string | null): DiffFileResult {
  return { path: "test.txt", leftLabel: "A", rightLabel: "B", leftText, rightText,
    binary: false, tooLarge: false, hunks: [], encoding: "utf-8", eolMismatch: false };
}

it("compares shared staged and local drafts against one another and the unchanged HEAD", () => {
  const head = "cat\r\nkeep\nend\n";
  const base = { headToIndex: pair(head, head), indexToLocal: pair(head, head) };
  const draft = stagingDraft(base, "bat\r\nkeep\nend\n", "bet\r\nextra\nkeep\nend\n");
  expect(draft.headToIndex.rightText).toBe("bat\r\nkeep\nend\n");
  expect(draft.indexToLocal.leftText).toBe(draft.headToIndex.rightText);
  const model = stagingModel(draft);
  expect(model.rows.map(row => row.map(cell => cell?.text ?? null))).toEqual([
    ["cat", "bat", "bet"], [null, null, "extra"], ["keep", "keep", "keep"], ["end", "end", "end"],
  ]);
  expect(base.headToIndex.hunks).toHaveLength(0);
});

it("represents a draft deletion and missing committed side without phantom lines", () => {
  const base = { headToIndex: pair(null, "one\n"), indexToLocal: pair("one\n", "one\n") };
  const rows = stagingModel(stagingDraft(base, "one revised\n", "")).rows;
  expect(rows.map(row => row.map(cell => cell?.text ?? null))).toEqual([[null, "one revised", null]]);
  expect(rows[0]?.[1]).toMatchObject({ added: true, removed: true });
});
