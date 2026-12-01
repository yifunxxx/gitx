import { afterEach, expect, it, vi } from "vitest";
import { EditorState, Transaction } from "@codemirror/state";
import { history, isolateHistory, redo, undo } from "@codemirror/commands";
import { createFileEditorState } from "@/features/file/fileEditorState";
import { parseSource, restoreEndings, sourceExtensions, sourceText } from "./preservedText";

afterEach(() => vi.restoreAllMocks());

it.each(["\n", "\r\n", "\r", "\n\r\n\r"])(
  "loads large files without full-document string normalization/splitting (%j)",
  (separator) => {
    const input = "\uFEFF" + ("const example = '正文';".repeat(6) + separator).repeat(4000);
    const replace = vi.spyOn(String.prototype, "replace");
    const split = vi.spyOn(String.prototype, "split");
    const state = createFileEditorState(input);
    const largeTransformCharacters = [replace, split].reduce(
      (sum, spy) =>
        sum +
        spy.mock.contexts.reduce<number>(
          (total, text) => total + (String(text).length > 100_000 ? String(text).length : 0),
          0,
        ),
      0,
    );
    vi.restoreAllMocks();
    expect(sourceText(state)).toBe(input);
    expect(largeTransformCharacters).toBe(0);
  },
);

it.each([
  "",
  "plain",
  "\uFEFF",
  "a\n",
  "a\r\n",
  "a\r",
  "\n\r\n\r",
  "\uFEFF中文😀\r\n\rnext\nend",
  "a\u2028b\u2029c",
  "\r\n\n\rfinal",
])("preserves every source character and normalized position in %j", (input) => {
  const source = parseSource(input);
  const state = EditorState.create({ doc: source.doc, extensions: sourceExtensions(source) });
  expect(state.doc.toString()).toBe(input.replace(/\r\n?/g, "\n"));
  expect(sourceText(state)).toBe(input);
  expect(source.preferred).toBe(input.match(/\r\n|\r|\n/)?.[0] ?? "\n");
  const tokens = [...input.matchAll(/\r\n|\r|\n/g)].map((match) => match[0]);
  expect(source.uniform).toBe(new Set(tokens).size <= 1);
  const actual = [];
  for (const cursor = source.endings.iter(); cursor.value; cursor.next())
    actual.push([cursor.from, cursor.to, cursor.value.text]);
  let position = 0;
  const expected = tokens.map((token, i) => {
    position += state.doc.line(i + 1).length;
    const from = position++;
    return [from, position, token];
  });
  expect(actual).toEqual(expected);
});

it("round trips mixed source replacements and history against a string model", () => {
  let seed = 210;
  const random = (max: number) => (seed = (seed * 1664525 + 1013904223) >>> 0) % max;
  const tokens = ["word", "中文", "😀", "\uFEFF", "\n", "\r\n", "\r", "\u2028", ""];
  for (let sample = 0; sample < 150; sample++) {
    const original = Array.from({ length: 50 }, () => tokens[random(tokens.length)]).join("");
    const replacement = Array.from({ length: 40 }, () => tokens[random(tokens.length)]).join("");
    const source = parseSource(original);
    const editor = {
      state: EditorState.create({
        doc: source.doc,
        extensions: [sourceExtensions(source), history()],
      }),
      dispatch: (transaction: Transaction) => {
        editor.state = transaction.state;
      },
    };
    const next = parseSource(replacement);
    editor.dispatch(
      editor.state.update({
        changes: { from: 0, to: editor.state.doc.length, insert: next.doc },
        effects: restoreEndings.of(next.endings),
        annotations: isolateHistory.of("full"),
      }),
    );
    expect(sourceText(editor.state)).toBe(replacement);
    expect(undo(editor)).toBe(true);
    expect(sourceText(editor.state)).toBe(original);
    expect(redo(editor)).toBe(true);
    expect(sourceText(editor.state)).toBe(replacement);
    editor.dispatch(
      editor.state.update({
        changes: { from: editor.state.doc.length, insert: "\nappended" },
        annotations: isolateHistory.of("full"),
      }),
    );
    expect(sourceText(editor.state)).toBe(replacement + source.preferred + "appended");
    undo(editor);
    expect(sourceText(editor.state)).toBe(replacement);
  }
});
