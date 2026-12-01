import { afterEach, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undo } from "@codemirror/commands";
import {
  lightweightEditorHighlights,
  tokenizeLine,
  type EditorLanguage,
} from "./lightweightHighlight";

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((view) => view.destroy()));

const keywords: [EditorLanguage, string][] = [
  ["ts", "const"],
  ["rust", "fn"],
  ["clike", "class"],
  ["python", "def"],
  ["json", "true"],
  ["css", "inherit"],
  ["html", "const"],
  ["shell", "export"],
  ["sql", "SELECT"],
];

it.each(keywords)("keeps a leading BOM outside the %s keyword %s", (lang, word) => {
  expect(tokenizeLine("\uFEFF" + word, lang).tokens).toEqual([
    { from: 1, to: word.length + 1, kind: "keyword" },
  ]);
  expect(tokenizeLine(word, lang).tokens).toEqual([
    { from: 0, to: word.length, kind: "keyword" },
  ]);
});

it("does not merge tokens across a FEFF separator inside a line", () => {
  const line = "const\uFEFFvalue = 1; return\uFEFFvalue;";
  expect(
    tokenizeLine(line, "ts").tokens
      .filter((token) => token.kind === "keyword")
      .map((token) => line.slice(token.from, token.to)),
  ).toEqual(["const", "return"]);
});

it.each([
  ['"text\uFEFFvalue"', "string", false],
  ["// text\uFEFFvalue", "comment", false],
  ["/* text\uFEFFvalue */", "comment", false],
  ["text\uFEFFvalue */", "comment", true],
] as const)("preserves FEFF as literal content in %s", (line, kind, inBlockComment) => {
  expect(tokenizeLine(line, "ts", inBlockComment).tokens).toEqual([
    { from: 0, to: line.length, kind },
  ]);
});

it("retains existing Chinese identifier and function highlighting", () => {
  const line = "const 变量 = 工具(1);";
  expect(
    tokenizeLine(line, "ts").tokens.map((token) => ({
      kind: token.kind,
      text: line.slice(token.from, token.to),
    })),
  ).toEqual([
    { kind: "keyword", text: "const" },
    { kind: "function", text: "工具" },
    { kind: "number", text: "1" },
  ]);
});

it("keeps syntax spans, text and selection correct when inserting and undoing a BOM", () => {
  const errors: unknown[] = [];
  const doc = "const alpha = 1;\nconst beta = 2;";
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection: { anchor: 6, head: 11 },
      extensions: [
        history(),
        lightweightEditorHighlights({ filePath: "sample.ts" }),
        EditorView.exceptionSink.of((error) => errors.push(error)),
      ],
    }),
  });
  views.push(view);
  view.dispatch({ changes: { from: 0, insert: "\uFEFF" } });
  expect(view.state.doc.toString()).toBe("\uFEFF" + doc);
  expect(view.state.selection.main.from).toBe(7);
  expect(view.state.selection.main.to).toBe(12);
  expect(Array.from(view.dom.querySelectorAll(".cm-tok-keyword"), (e) => e.textContent))
    .toEqual(["const", "const"]);
  expect(undo(view)).toBe(true);
  expect(view.state.doc.toString()).toBe(doc);
  expect(view.state.selection.main.from).toBe(6);
  expect(view.state.selection.main.to).toBe(11);
  expect(errors).toEqual([]);
});
