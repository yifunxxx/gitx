import { afterEach, expect, it, vi } from "vitest";
import { EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { codeFolding, foldEffect, unfoldEffect } from "@codemirror/language";
import { history, undo } from "@codemirror/commands";
import {
  lightweightEditorHighlights,
  SyntaxBlockContext,
  tokenizeLine,
  type BlockCommentState,
  type EditorLanguage,
} from "./lightweightHighlight";

const views: EditorView[] = [];
afterEach(() => {
  views.splice(0).forEach((view) => view.destroy());
  vi.restoreAllMocks();
});

function editor(lines: string[], filePath: string, first = 200) {
  let viewportLine = first;
  vi.spyOn(EditorView.prototype, "visibleRanges", "get").mockImplementation(function (
    this: EditorView,
  ) {
    const from = this.state.doc.line(Math.min(viewportLine, this.state.doc.lines)).from;
    const to = this.state.doc.line(Math.min(viewportLine + 5, this.state.doc.lines)).to;
    return [{ from, to }];
  });
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: Text.of(lines),
      extensions: [
        history(),
        lightweightEditorHighlights({
          filePath,
          activeLine: false,
          paragraph: false,
          wordMatch: false,
          brackets: false,
        }),
      ],
    }),
  });
  views.push(view);
  return {
    view,
    move(line: number) {
      viewportLine = line;
      // A real edit forces the plugin to rebuild with the controlled visible range.
      view.dispatch({ changes: { from: view.state.doc.length, insert: " " } });
    },
  };
}

function kinds(view: EditorView, lineNumber: number) {
  const line = view.state.doc.line(lineNumber);
  const result: string[] = [];
  for (const provider of view.state.facet(EditorView.decorations)) {
    const decorations = typeof provider === "function" ? provider(view) : provider;
    decorations.between(line.from, line.to, (from, to, value) => {
      if (from < line.to && to > line.from) result.push(value.spec.class);
    });
  }
  return result;
}

it.each([
  ["sample.ts", "/*", "*/", "cm-tok-comment"],
  ["sample.rs", "/*", "*/", "cm-tok-comment"],
  ["sample.css", "/*", "*/", "cm-tok-comment"],
  ["sample.sql", "/*", "*/", "cm-tok-comment"],
  ["sample.html", "<!--", "-->", "cm-tok-comment"],
  ["sample.md", "```ts", "```", "cm-tok-string"],
  ["sample.md", "~~~ts", "~~~", "cm-tok-string"],
])("preserves long block context for %s (%s)", (filePath, open, close, kind) => {
  const { view, move } = editor(
    [
      open,
      ...Array(400).fill("const body = 123;"),
      close,
      ...Array(100).fill(filePath.endsWith("md") ? "# heading" : "const outside = 456;"),
    ],
    filePath,
  );
  expect(kinds(view, 200)).toEqual([kind]);
  move(450);
  expect(kinds(view, 450)).not.toContain(kind);
  move(100);
  expect(kinds(view, 100)).toEqual([kind]);
});

it("invalidates distant context after editing and undoing the opener", () => {
  const { view } = editor(["/*", ...Array(400).fill("const body = 123;"), "*/"], "sample.ts");
  expect(kinds(view, 200)).toEqual(["cm-tok-comment"]);
  view.dispatch({ changes: { from: 0, to: 2, insert: "//" } });
  expect(kinds(view, 200)).toContain("cm-tok-keyword");
  undo(view);
  expect(kinds(view, 200)).toEqual(["cm-tok-comment"]);
});

it.each(['const text = "/*";', "// /* not a block", "/* closed */"])(
  "does not treat %s as an open block",
  (prefix) => {
    const { view } = editor([prefix, ...Array(400).fill("const body = 123;")], "sample.ts");
    expect(kinds(view, 200)).toContain("cm-tok-keyword");
    expect(kinds(view, 200)).not.toContain("cm-tok-comment");
  },
);

it("keeps ordinary code after a distant closed block and on the first line", () => {
  const { view, move } = editor(
    [
      "const first = 1;",
      "/*",
      ...Array(120).fill("comment"),
      "*/",
      ...Array(400).fill("const body = 123;"),
    ],
    "sample.ts",
  );
  expect(kinds(view, 200)).toContain("cm-tok-keyword");
  move(1);
  expect(kinds(view, 1)).toContain("cm-tok-keyword");
});

it.each(["ts", "rust", "clike", "json", "css", "html", "markdown"] as EditorLanguage[])(
  "matches a complete forward context scan through edits in %s",
  (lang) => {
    const samples = [
      "/*",
      "*/",
      "const value = 1;",
      '"/* quoted */"',
      "// /* ignored",
      "/* closed */ /* open",
      "*/ /*",
      "<!--",
      "-->",
      "```ts",
      "```",
      "~~~",
      "",
      "😀中文",
      " ".repeat(4100),
      "/*" + "x".repeat(4100),
    ];
    let seed = 211;
    const random = (max: number) => (seed = (seed * 1664525 + 1013904223) >>> 0) % max;
    let doc = Text.of(Array.from({ length: 600 }, () => samples[random(samples.length)]!));
    const context = new SyntaxBlockContext(lang);
    for (let edit = 0; edit < 40; edit++) {
      let block: BlockCommentState = false;
      for (let line = 1; line <= doc.lines; line++) {
        expect(context.before(doc, line), `edit=${edit}, line=${line}`).toBe(block);
        block = tokenizeLine(doc.line(line).text, lang, block).inBlockComment;
      }
      const line = doc.line(1 + random(doc.lines));
      doc = doc.replace(
        line.from,
        line.to,
        Text.of([samples[random(samples.length)]!, samples[random(samples.length)]!]),
      );
    }
  },
);

it("reuses unchanged text subtrees for repeated distant lookups and edits", () => {
  const line = "const value = 123; ".repeat(8);
  const doc = Text.of(["/*", ...Array(20_000).fill(line), "*/", line]);
  const context = new SyntaxBlockContext("ts");
  expect(context.before(doc, 20_001)).toBe(true);
  const includes = String.prototype.includes;
  let scanned = 0;
  vi.spyOn(String.prototype, "includes").mockImplementation(function (this: string, ...args) {
    if (this.length >= line.length) scanned += this.length;
    return includes.apply(this, args);
  });
  for (let i = 0; i < 10; i++) expect(context.before(doc, 19_990 + i)).toBe(true);
  expect(scanned).toBeLessThan(100_000);
  scanned = 0;
  expect(new SyntaxBlockContext("ts").before(doc, 20_001)).toBe(true);
  expect(scanned).toBeLessThan(100_000);
  scanned = 0;
  const next = doc.replace(0, 2, Text.of(["//"]));
  expect(context.before(next, 20_001)).toBe(false);
  // Editing the opener changes every later state, but does not require
  // rescanning text in the unchanged subtrees to recompute their transitions.
  expect(scanned).toBeLessThan(100_000);
  expect(context.before(doc, 20_001)).toBe(true);
});

it("keeps summaries separate when the same document changes language", () => {
  const doc = Text.of(["/*", ...Array(100).fill("const body = 1;"), "*/"]);
  expect(new SyntaxBlockContext("ts").before(doc, 80)).toBe(true);
  expect(new SyntaxBlockContext("markdown").before(doc, 80)).toBe(false);
  expect(new SyntaxBlockContext("ts").before(doc, 80)).toBe(true);
  expect(new SyntaxBlockContext("plain").before(doc, 80)).toBe(false);
});

it("preserves a block comment below a line with an inline fold", () => {
  const text = 'const padding = "' + "a".repeat(64) + '"; /* open';
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: Text.of([text, "const inside = 1;", "*/ const outside = 2;"]),
      extensions: [codeFolding(), lightweightEditorHighlights({
        filePath: "sample.ts", activeLine: false, paragraph: false, wordMatch: false, brackets: false,
      })],
    }),
  });
  views.push(view);
  const fold = { from: 20, to: 60 };
  expect(kinds(view, 2)).toEqual(["cm-tok-comment"]);
  view.dispatch({ effects: foldEffect.of(fold) });
  expect(view.visibleRanges).toHaveLength(2);
  expect(kinds(view, 2)).toEqual(["cm-tok-comment"]);
  view.dispatch({ effects: unfoldEffect.of(fold) });
  expect(kinds(view, 2)).toEqual(["cm-tok-comment"]);
});
