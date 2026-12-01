import { afterEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  lightweightEditorHighlights,
  tokenizeLine,
  type EditorLanguage,
} from "./lightweightHighlight";

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((view) => view.destroy()));

const cases: [EditorLanguage, string][] = [
  ["ts", 'const path = "C:\\'],
  ["ts", "const path = 'C:\\"],
  ["ts", "const path = `C:\\"],
  ["rust", 'let path = "C:\\'],
  ["python", 'path = "C:\\'],
  ["json", '"path": "C:\\'],
  ["yaml", 'path: "C:\\'],
  ["css", 'content: "C:\\'],
  ["html", '<div title="C:\\'],
  ["shell", 'path="C:\\'],
  ["sql", "SELECT 'C:\\"],
];

describe("highlighting incomplete strings during editing", () => {
  it.each(cases)("keeps %s string ranges inside the actual line: %s", (lang, line) => {
    for (let end = 0; end <= line.length; end++) {
      const prefix = line.slice(0, end);
      const { tokens } = tokenizeLine(prefix, lang);
      for (const token of tokens) {
        expect(token.from).toBeGreaterThanOrEqual(0);
        expect(token.to).toBeGreaterThan(token.from);
        expect(token.to).toBeLessThanOrEqual(prefix.length);
      }
    }
    expect(tokenizeLine(line, lang).tokens.at(-1)?.to).toBe(line.length);
  });

  it.each(["ts", "yaml"])("keeps valid escaped quotes and backslashes in %s strings", (lang) => {
    const line = String.raw`"escaped \"quote\" and \\"`;
    expect(tokenizeLine(line, lang as EditorLanguage).tokens).toEqual([
      { from: 0, to: line.length, kind: "string" },
    ]);
  });

  it.each(["file.ts", "file.yaml"])("keeps %s highlighting alive while typing and deleting a trailing escape", (filePath) => {
    const errors: unknown[] = [];
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc: '"draft',
        extensions: [
          lightweightEditorHighlights({ filePath }),
          EditorView.exceptionSink.of((error) => errors.push(error)),
        ],
      }),
    });
    views.push(view);
    view.dispatch({ changes: { from: view.state.doc.length, insert: "\\" } });
    expect(errors).toEqual([]);
    expect(view.dom.querySelector(".cm-tok-string")?.textContent).toBe('"draft\\');
    view.dispatch({ changes: { from: view.state.doc.length - 1, to: view.state.doc.length, insert: '"' } });
    expect(errors).toEqual([]);
    expect(view.dom.querySelector(".cm-tok-string")?.textContent).toBe('"draft"');
  });
});
