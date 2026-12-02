import { afterEach, expect, it, vi } from "vitest";
import { EditorSelection, EditorState, StateEffect, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undoDepth } from "@codemirror/commands";
import { selectWordOrNextOccurrence } from "./editorSearch";

let view: EditorView | undefined;
afterEach(() => { view?.destroy(); view = undefined; });

function fixture(doc: string | Text, ranges: [number, number][], mainIndex = 0) {
  view?.destroy();
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(ranges.map(([anchor, head]) => EditorSelection.range(anchor, head)), mainIndex),
      extensions: [EditorState.allowMultipleSelections.of(true), history()],
    }),
  });
  return view;
}

it.each(["near", "wrap"])("finds a %s match in an 8 MiB document without materializing the document", (scenario) => {
  const doc = Text.of(["alpha alpha", ...Array.from({ length: 8192 }, () => "x".repeat(1023)), "alpha"]);
  const cm = fixture(doc, scenario === "near" ? [[0, 5]] : [[doc.length - 5, doc.length]]);
  const flatten = vi.spyOn(doc, "toString");
  const reads = vi.spyOn(doc, "sliceString");
  try {
    expect(selectWordOrNextOccurrence(cm)).toBe(true);
    expect(cm.state.selection.main.from).toBe(scenario === "near" ? 6 : 0);
    expect(flatten).not.toHaveBeenCalled();
    const materialized = reads.mock.calls.reduce((sum, [from = 0, to = doc.length]) => sum + to - from, 0);
    expect(materialized).toBeLessThan(128 * 1024);
    expect(cm.state.doc).toBe(doc);
    expect(undoDepth(cm.state)).toBe(0);
  } finally { flatten.mockRestore(); reads.mockRestore(); }
});

it.each(["entire document", "small disjoint gaps"])('does not read an unmatchable 8 MiB selection: %s', (scenario) => {
  const doc = Text.of(Array.from({ length: 8192 }, () => "x".repeat(1023)));
  const middle = doc.length >>> 1;
  const ranges: [number, number][] = scenario === "entire document"
    ? [[doc.length, 0]]
    : [[0, 2], [middle + 24, 3], [middle + 30, doc.length - 2]];
  const cm = fixture(doc, ranges, scenario === "entire document" ? 0 : 1);
  const original = cm.state;
  const reads = vi.spyOn(doc, "sliceString");
  try {
    expect(selectWordOrNextOccurrence(cm)).toBe(false);
    expect(reads).not.toHaveBeenCalled();
    expect(cm.state).toBe(original);
  } finally { reads.mockRestore(); }
});

it("uses document positions to find multiline selections with CRLF serialization", () => {
  const cm = fixture(Text.of(["A", "B", "A", "B"]), [[3, 0]]);
  cm.dispatch({ effects: StateEffect.appendConfig.of(EditorState.lineSeparator.of("\r\n")) });
  expect(cm.state.sliceDoc(0, 3)).toBe("A\r\nB");
  expect(selectWordOrNextOccurrence(cm)).toBe(true);
  expect(cm.state.selection.main.from).toBe(4);
  expect(cm.state.selection.main.to).toBe(7);
  expect(cm.state.sliceDoc(cm.state.selection.main.from, cm.state.selection.main.to)).toBe("A\r\nB");
});

it.each([8190, 8191, 8192, 8193, 16383])("finds a match spanning a search chunk near offset %i", (offset) => {
  const original = `needle${"x".repeat(offset - 6)}needle`;
  const cm = fixture(original, [[0, 6]]);
  expect(selectWordOrNextOccurrence(cm)).toBe(true);
  expect(cm.state.selection.main.from).toBe(offset);
  expect(cm.state.selection.main.to).toBe(offset + 6);
});

it("finds a multiline literal across both document lines and search chunks", () => {
  const needle = "ab\ncd";
  const original = needle + "x".repeat(8192) + needle;
  const cm = fixture(original, [[0, needle.length]]);
  expect(selectWordOrNextOccurrence(cm)).toBe(true);
  expect(cm.state.selection.main.from).toBe(8192 + needle.length);
});

it("finds a selected literal longer than a normal search chunk", () => {
  const needle = `${"x".repeat(9000)}END`;
  const offset = 35000;
  const cm = fixture(`${needle}${"-".repeat(offset - needle.length)}${needle}`, [[0, needle.length]]);
  expect(selectWordOrNextOccurrence(cm)).toBe(true);
  expect(cm.state.selection.main.from).toBe(offset);
});

it("keeps exact case and Unicode code-unit matching", () => {
  const original = "é É e\u0301 é";
  const cm = fixture(original, [[1, 0]]);
  expect(selectWordOrNextOccurrence(cm)).toBe(true);
  expect(cm.state.selection.main.from).toBe(original.lastIndexOf("é"));
  expect(cm.state.selection.ranges[0]!.anchor).toBe(1);
});

it("keeps surrogate-pair matches and positions intact", () => {
  const cm = fixture("😀x😀x", [[0, 3]]);
  expect(selectWordOrNextOccurrence(cm)).toBe(true);
  expect(cm.state.selection.main.from).toBe(3);
  expect(cm.state.selection.main.to).toBe(6);
});

it("wraps into an unselected gap and skips partial overlaps", () => {
  const cm = fixture("aaaaaaa", [[0, 2], [5, 7]], 1);
  expect(selectWordOrNextOccurrence(cm)).toBe(true);
  expect(cm.state.selection.main.from).toBe(2);
  expect(cm.state.selection.main.to).toBe(4);
  const selection = cm.state.selection;
  expect(selectWordOrNextOccurrence(cm)).toBe(false);
  expect(cm.state.selection.eq(selection)).toBe(true);
});

it("does not add a match spanning an existing empty cursor", () => {
  const cm = fixture("abc abc", [[1, 1], [4, 7]], 1);
  const selection = cm.state.selection;
  expect(selectWordOrNextOccurrence(cm)).toBe(false);
  expect(cm.state.selection.eq(selection)).toBe(true);
});

it("uses the main range's literal and starts after the last range", () => {
  const cm = fixture("cat dog cat", [[0, 3], [4, 7]], 0);
  expect(selectWordOrNextOccurrence(cm)).toBe(true);
  expect(cm.state.selection.main.from).toBe(8);
  expect(cm.state.selection.ranges).toHaveLength(3);
});

it("terminates without modifying text or selections when every match is selected", () => {
  const cm = fixture("cat cat", [[0, 3], [4, 7]]);
  const state = cm.state;
  expect(selectWordOrNextOccurrence(cm)).toBe(false);
  expect(cm.state).toBe(state);
});

it("still expands a word at an empty main cursor", () => {
  const cm = fixture("alpha beta", [[2, 2]]);
  expect(selectWordOrNextOccurrence(cm)).toBe(true);
  expect(cm.state.selection.main.from).toBe(0);
  expect(cm.state.selection.main.to).toBe(5);
});

it("agrees with a complete literal-match oracle across varied nonoverlapping selections", () => {
  let seed = 200;
  const random = (max: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % max; };
  for (let sample = 0; sample < 150; sample++) {
    const text = Array.from({ length: 50 }, () => "ab é\n"[random(5)]).join("");
    const ranges: [number, number][] = [];
    for (let from = random(4); from < text.length; from += random(5) + 6) {
      const to = Math.min(text.length, from + random(4));
      ranges.push(random(2) ? [from, to] : [to, from]);
    }
    const nonempty = ranges.map((r, index) => r[0] === r[1] ? -1 : index).filter(index => index >= 0);
    if (!nonempty.length) continue;
    const cm = fixture(text, ranges, nonempty[random(nonempty.length)]!);
    const before = cm.state.selection, main = before.main, last = before.ranges.at(-1)!;
    const needle = text.slice(main.from, main.to);
    const matches = [];
    for (let index = 0; index + needle.length <= text.length; index++) {
      const end = index + needle.length;
      if (text.startsWith(needle, index) && before.ranges.every(r => end <= r.from || index >= r.to)) matches.push(index);
    }
    const expected = matches.find(index => index >= last.to) ?? matches[0];
    expect(selectWordOrNextOccurrence(cm), `sample ${sample}`).toBe(expected !== undefined);
    expect(cm.state.doc.toString()).toBe(text);
    if (expected === undefined) expect(cm.state.selection.eq(before)).toBe(true);
    else {
      expect(cm.state.selection.main.from).toBe(expected);
      expect(cm.state.selection.main.to).toBe(expected + needle.length);
      // CodeMirror absorbs an empty cursor exactly at the new range's boundary.
      const normalized = EditorSelection.create([
        ...before.ranges, EditorSelection.range(expected, expected + needle.length),
      ], before.ranges.length);
      expect(cm.state.selection.eq(normalized)).toBe(true);
    }
  }
});
