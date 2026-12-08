import { expect, it } from "vitest";
import { undo, redo } from "@codemirror/commands";
import type { EditorState } from "@codemirror/state";
import type { Merge3Block, Merge3Result } from "@/lib/backend";
import { sourceText } from "@/components/common/preservedText";
import {
  createMergeState,
  decideAllMergeSide,
  decideMergeSide,
  mergeRanges,
  pendingMergeCount,
} from "./mergeDocument";

const conflict = (base: string): Merge3Block => ({
  kind: "conflict",
  baseLines: [base],
  oursLines: ["left\n"],
  theirsLines: ["right\n"],
  resultLines: [],
  isSimple: false,
});
const equal = (text: string): Merge3Block => ({
  ...conflict(text),
  kind: "equal",
  resultLines: [text],
});
function setup(...blocks: Merge3Block[]) {
  const merge: Merge3Result = {
    blocks,
    conflictCount: blocks.filter((b) => b.kind === "conflict").length,
  };
  const view = {
    state: createMergeState(merge),
    dispatch(tr: { state: EditorState }) {
      view.state = tr.state;
    },
  };
  return { view, merge };
}

it("finishes a hand-edited conflict without a separate confirmation and restores decisions on undo/redo", () => {
  const { view } = setup(conflict("base\r\n"), equal("tail"));
  view.state = view.state.update({ changes: { from: 0, to: 4, insert: "manual" } }).state;
  expect(sourceText(view.state)).toBe("manual\r\ntail");
  expect(pendingMergeCount(view.state)).toBe(0);
  expect(undo(view)).toBe(true);
  expect(sourceText(view.state)).toBe("base\r\ntail");
  expect(pendingMergeCount(view.state)).toBe(1);
  expect(redo(view)).toBe(true);
  expect(pendingMergeCount(view.state)).toBe(0);
});

it.each(["combined\nresult", ""])(
  "resolves all conflicts touched by a whole-result replacement with %j",
  (text) => {
    const { view } = setup(conflict("first\n"), equal("between\n"), conflict("second"));
    view.state = view.state.update({
      changes: { from: 0, to: view.state.doc.length, insert: text },
    }).state;
    expect(sourceText(view.state)).toBe(text);
    expect(pendingMergeCount(view.state)).toBe(0);
    undo(view);
    expect(pendingMergeCount(view.state)).toBe(2);
  },
);

it("keeps untouched conflicts pending and bulk choices preserve the manual result", () => {
  const { view, merge } = setup(conflict("first\n"), equal("between\n"), conflict("second"));
  view.state = view.state.update({ changes: { from: 0, to: 5, insert: "manual" } }).state;
  expect(pendingMergeCount(view.state)).toBe(1);
  expect(decideMergeSide(view.state, merge, 0, "ours", "accept")).toBeNull();
  view.state = view.state.update(decideAllMergeSide(view.state, merge, "theirs")!).state;
  expect(sourceText(view.state)).toBe("manual\nbetween\nright\n");
  expect(pendingMergeCount(view.state)).toBe(0);
});

it("does not reopen a resolved conflict when its accepted result is edited", () => {
  const { view, merge } = setup(conflict("base\n"));
  view.state = view.state.update(decideAllMergeSide(view.state, merge, "ours")!).state;
  view.state = view.state.update({ changes: { from: 0, to: 4, insert: "polished" } }).state;
  expect(pendingMergeCount(view.state)).toBe(0);
  expect(sourceText(view.state)).toBe("polished\n");
  undo(view);
  expect(sourceText(view.state)).toBe("left\n");
  expect(pendingMergeCount(view.state)).toBe(0);
  undo(view);
  expect(pendingMergeCount(view.state)).toBe(1);
});

it("typing at the start of the next conflict does not resolve the preceding conflict", () => {
  const { view } = setup(conflict("first\n"), conflict("second\n"));
  view.state = view.state.update({ changes: { from: 6, insert: "manual " } }).state;
  expect(view.state.field(mergeRanges).map((r) => r.manual)).toEqual([false, true]);
  expect(pendingMergeCount(view.state)).toBe(1);
});

it("typing in unchanged text immediately after a conflict does not resolve it", () => {
  const { view } = setup(conflict("first\n"), equal("tail"));
  view.state = view.state.update({ changes: { from: 6, insert: "manual " } }).state;
  expect(view.state.field(mergeRanges)[0]!.manual).toBe(false);
  expect(pendingMergeCount(view.state)).toBe(1);
});

it("recognizes an insertion into an empty base conflict", () => {
  const { view } = setup(equal("prefix\n"), conflict(""), equal("tail"));
  view.state = view.state.update({ changes: { from: 7, insert: "manual\n" } }).state;
  expect(pendingMergeCount(view.state)).toBe(0);
  expect(sourceText(view.state)).toBe("prefix\nmanual\ntail");
});

it("recognizes a whole-result replacement containing empty conflicts at both ends", () => {
  const { view } = setup(conflict(""), equal("middle\n"), conflict(""));
  view.state = view.state.update({
    changes: { from: 0, to: view.state.doc.length, insert: "manual" },
  }).state;
  expect(pendingMergeCount(view.state)).toBe(0);
});

it("recognizes typing at EOF in a conflict without a final newline", () => {
  const { view } = setup(conflict("base"));
  view.state = view.state.update({ changes: { from: 4, insert: " manual" } }).state;
  expect(pendingMergeCount(view.state)).toBe(0);
});

it("an insertion after a conflict's final newline leaves that conflict pending", () => {
  const { view } = setup(conflict("base\n"));
  view.state = view.state.update({ changes: { from: 5, insert: "new line" } }).state;
  expect(pendingMergeCount(view.state)).toBe(1);
});
