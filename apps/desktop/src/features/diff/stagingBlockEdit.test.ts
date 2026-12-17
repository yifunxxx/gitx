import { EditorState, RangeSet } from "@codemirror/state";
import { history, isolateHistory, undo } from "@codemirror/commands";
import { expect, it } from "vitest";
import { parseSource, restoreEndings, sourceExtensions, sourceText } from "@/components/common/preservedText";
import type { DiffFileResult } from "@/lib/backend/bindings";
import { stagingDraft } from "./stagingDraft";
import { stagingBlockEdit } from "./stagingBlockEdit";

function pair(leftText: string, rightText: string): DiffFileResult {
  return { path: "file.txt", leftLabel: "A", rightLabel: "B", leftText, rightText,
    binary: false, tooLarge: false, hunks: [], encoding: "utf-8", eolMismatch: false };
}

function apply(destination: string, comparison: DiffFileResult, block: number, from: "left" | "right") {
  const transfer = stagingBlockEdit(comparison, block, from);
  expect(transfer).toBeDefined();
  const edit = transfer!;
  const text = parseSource(destination);
  const addition = parseSource(edit.insert);
  const previous = EditorState.create({ doc: text.doc, extensions: [sourceExtensions(text), history()] });
  const endings = [];
  for (const entry = addition.endings.iter(); entry.value; entry.next())
    endings.push(entry.value.range(edit.from + entry.from, edit.from + entry.to));
  let state = previous.update({ changes: { from: edit.from, to: edit.to, insert: addition.doc },
    effects: restoreEndings.of(RangeSet.of(endings)), annotations: isolateHistory.of("full"), userEvent: "input.git" }).state;
  const saved = sourceText(state);
  expect(undo({ state, dispatch: tx => { state = tx.state; } })).toBe(true);
  expect(sourceText(state)).toBe(destination);
  return saved;
}

it("transfers only the second consecutive change in a contextual hunk and undoes it byte for byte", () => {
  const staged = "first-stage\r\nkeep\rsecond-stage\r\nend";
  const worktree = "first-local\nkeep\nsecond-local\nend";
  const comparison = pair(staged, worktree);
  comparison.hunks = [{ index: 0, header: "", oldStart: 1, newStart: 1, oldLines: 4, newLines: 4,
    lines: ["-first-stage", "+first-local", " keep", "-second-stage", "+second-local", " end"] }];
  expect(apply(staged, comparison, 1, "right")).toBe("first-stage\r\nkeep\rsecond-local\nend");
  expect(apply(worktree, comparison, 1, "left")).toBe("first-local\nkeep\nsecond-stage\r\nend");
  expect(stagingBlockEdit(comparison, 2, "left")).toBeUndefined();
});

it.each([
  ["root\n", "extra\nroot\n"],
  ["root\n", "root\nextra\n"],
  ["root", "root\nextra"],
  ["root\n", "root"],
  ["", "text\n"],
  ["first\nlast\n", "first\nextra\nlast\n"],
])("round trips a one-block draft diff %j -> %j in both directions", (older, edited) => {
  const base = { headToIndex: pair(older, older), indexToLocal: pair(older, older) };
  const comparison = stagingDraft(base, older, edited).indexToLocal;
  expect(apply(older, comparison, 0, "right")).toBe(edited);
  expect(apply(edited, comparison, 0, "left")).toBe(older);
});
