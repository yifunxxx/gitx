import { afterEach, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { lightweightEditorHighlights } from "./lightweightHighlight";

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((view) => view.destroy()));

function editor(lines: string[], anchor: number, head = anchor) {
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: lines.join("\n"),
      selection: { anchor, head },
      extensions: [history(), lightweightEditorHighlights({ filePath: "example.ts" })],
    }),
  });
  views.push(view);
  return view;
}

it.each([
  ["// before alpha and alpha after", "comment"],
  ['"before alpha and alpha after"', "string"],
])("keeps both occurrences inside one colored token in %s", (text, kind) => {
  const view = editor(["alpha", text], 2);
  const line = view.contentDOM.querySelectorAll(".cm-line")[1]!;
  const colored = line.querySelectorAll(".cm-tok-" + kind);
  expect(colored).toHaveLength(1);
  expect(colored[0]!.textContent).toBe(text);
  expect(Array.from(colored[0]!.querySelectorAll(".cm-word-match"), (el) => el.textContent))
    .toEqual(["alpha", "alpha"]);
  expect(view.state.selection.main.head).toBe(2);
});

it("preserves a single visible phrase across syntax boundaries, edits and undo", () => {
  const phrase = '123 + "repeat';
  const text = '123 + "repeat value"';
  const view = editor([text, text], 0, phrase.length);
  const matches = () => Array.from(view.contentDOM.querySelectorAll(".cm-word-match"), (el) => el.textContent);
  const second = view.state.doc.line(2).from;
  expect(matches()).toEqual([phrase]);
  view.dispatch({ changes: { from: second, to: second + 3, insert: "789" } });
  expect(matches()).toEqual([]);
  expect(undo(view)).toBe(true);
  expect(matches()).toEqual([phrase]);
  expect(view.state.doc.toString()).toBe([text, text].join("\n"));
});
