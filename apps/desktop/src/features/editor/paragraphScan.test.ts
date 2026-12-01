import { afterEach, expect, it, vi } from "vitest";
import { EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undo } from "@codemirror/commands";
import { findActiveParagraphLines, lightweightEditorHighlights } from "./lightweightHighlight";

const views: EditorView[] = [];
const longBlank = " ".repeat(65536);
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});
function editor(lines: string[], lineNumber = 1) {
  const doc = Text.of(lines);
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection: { anchor: doc.line(lineNumber).from },
      extensions: [
        history(),
        ...lightweightEditorHighlights({
          paragraph: true,
          activeLine: false,
          wordMatch: false,
          brackets: false,
        }),
      ],
    }),
  });
  views.push(view);
  return view;
}
function countedScans(run: () => void) {
  const trim = String.prototype.trim;
  let scanned = 0;
  const spy = vi.spyOn(String.prototype, "trim").mockImplementation(function (this: string) {
    if (this.length >= longBlank.length) scanned++;
    return trim.call(this);
  });
  try {
    run();
  } finally {
    spy.mockRestore();
  }
  return scanned;
}
const paragraphLines = (view: EditorView) =>
  Array.from(view.dom.querySelectorAll(".cm-active-paragraph"), (node) => node.textContent);

it.each(["current", "neighbor", "padded"])(
  "does not rescan unchanged long %s lines on cursor updates",
  (kind) => {
    const view = editor(
      kind === "current"
        ? [longBlank]
        : kind === "neighbor"
          ? ["alpha", "beta", longBlank, "end"]
          : [longBlank + "x" + longBlank, "beta"],
    );
    const doc = view.state.doc;
    expect(
      countedScans(() => {
        for (let i = 1; i <= 8; i++)
          view.dispatch({ selection: { anchor: kind === "neighbor" ? (i % 2 ? 1 : 7) : i } });
      }),
    ).toBe(0);
    expect(view.state.doc).toBe(doc);
  },
);

it("reuses an unchanged long neighbor while typing and deleting in other lines", () => {
  const view = editor(["alpha", "beta", longBlank, "end"]);
  expect(
    countedScans(() => {
      for (let i = 0; i < 8; i++) {
        view.dispatch({ changes: { from: 1, insert: "X" } });
        view.dispatch({ changes: { from: 1, to: 2 } });
      }
    }),
  ).toBe(0);
  expect(view.state.doc.line(1).text).toBe("alpha");
  expect(paragraphLines(view)).toEqual(["alpha", "beta"]);
});

it("maps cached long lines when newlines are inserted or removed before them", () => {
  const view = editor(["alpha", longBlank, "end"], 2);
  expect(
    countedScans(() => {
      view.dispatch({ changes: { from: 0, insert: "new\n" } });
      view.dispatch({ changes: { from: 0, to: 4 } });
      view.dispatch({ selection: { anchor: view.state.doc.line(2).from + 1 } });
    }),
  ).toBe(0);
  expect(paragraphLines(view)).toEqual([]);
});

it.each([0, longBlank.length / 2, longBlank.length])(
  "invalidates a long blank line changed at offset %i and restores it on undo",
  (pos) => {
    const view = editor([longBlank, "beta"]);
    expect(paragraphLines(view)).toEqual([]);
    expect(countedScans(() => view.dispatch({ changes: { from: pos, insert: "x" } }))).toBe(1);
    expect(paragraphLines(view)).toHaveLength(2);
    expect(countedScans(() => undo(view))).toBe(1);
    expect(paragraphLines(view)).toEqual([]);
    expect(view.state.doc.line(1).text).toBe(longBlank);
  },
);

it("invalidates cached boundaries when a newline joins a blank and nonblank line", () => {
  const view = editor([longBlank, "second", "third"], 2);
  expect(paragraphLines(view)).toEqual(["second", "third"]);
  view.dispatch({ changes: { from: longBlank.length, to: longBlank.length + 1 } });
  expect(paragraphLines(view)).toHaveLength(2);
  expect(paragraphLines(view)[0]).toContain("second");
  undo(view);
  expect(paragraphLines(view)).toEqual(["second", "third"]);
});

it("invalidates a nonblank cached line when splitting it into blank and nonblank lines", () => {
  const view = editor([longBlank + "alpha", "beta"]);
  expect(paragraphLines(view)).toHaveLength(2);
  view.dispatch({ changes: { from: longBlank.length, insert: "\n" } });
  expect(paragraphLines(view)).toEqual([]);
  view.dispatch({ selection: { anchor: longBlank.length + 1 } });
  expect(paragraphLines(view)).toEqual(["alpha", "beta"]);
});

it("evicts old classifications instead of retaining a visited line for every document row", () => {
  const view = editor(Array.from({ length: 200 }, () => longBlank));
  for (let line = 2; line <= 200; line++)
    view.dispatch({ selection: { anchor: view.state.doc.line(line).from } });
  expect(countedScans(() => view.dispatch({ selection: { anchor: 1 } }))).toBe(1);
  expect(countedScans(() => view.dispatch({ selection: { anchor: 2 } }))).toBe(0);
});

it.each(["\t\u00a0\uFEFF\u2003", "\r\u2028\u2029"])(
  "keeps exact JavaScript whitespace semantics for %j",
  (blank) => {
    const view = editor(["first", blank, "last"]);
    expect(paragraphLines(view)).toEqual([]);
    view.dispatch({ changes: { from: 6, to: 6 + blank.length, insert: "content" } });
    expect(paragraphLines(view)).toHaveLength(3);
    undo(view);
    expect(paragraphLines(view)).toEqual([]);
  },
);

it("keeps the existing 40-line radius while the cursor crosses a long paragraph", () => {
  const view = editor(
    Array.from({ length: 100 }, (_, i) => "row " + i),
    50,
  );
  expect(findActiveParagraphLines(view.state.doc, 50)).toEqual({ fromLine: 10, toLine: 90 });
  view.dispatch({ selection: { anchor: view.state.doc.line(60).from } });
  expect(findActiveParagraphLines(view.state.doc, 60)).toEqual({ fromLine: 20, toLine: 100 });
});

it("matches uncached paragraph boundaries across edits, multiple changes, and document replacement", () => {
  const view = editor(Array.from({ length: 90 }, (_, i) => (i % 7 === 0 ? " \t" : "row " + i)));
  let seed = 206;
  const random = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % limit;
  };
  for (let step = 0; step < 150; step++) {
    const length = view.state.doc.length;
    if (step % 31 === 0)
      view.dispatch({ changes: { from: 0, to: length, insert: "first\n \t\nlast\nmore" } });
    else if (step % 3 === 0)
      view.dispatch({
        changes: [
          { from: 0, insert: "top\n" },
          { from: length, insert: "\nend" },
        ],
      });
    else {
      const from = random(length + 1),
        to = Math.min(length, from + random(4));
      view.dispatch({
        changes: { from, to, insert: ["", "x", "\n", " \t", "\u00a0\ntext"][random(5)]! },
      });
    }
    view.dispatch({ selection: { anchor: random(view.state.doc.length + 1) } });
    const doc = view.state.doc,
      head = doc.lineAt(view.state.selection.main.head).number;
    const expected = findActiveParagraphLines(doc, head);
    const actual: number[] = [];
    for (const provider of view.state.facet(EditorView.decorations)) {
      const decorations = typeof provider === "function" ? provider(view) : provider;
      decorations.between(0, doc.length, (from, _to, value) => {
        if (value.spec.class === "cm-active-paragraph") actual.push(doc.lineAt(from).number);
      });
    }
    expect(actual, `step ${step}`).toEqual(
      expected
        ? Array.from(
            { length: expected.toLine - expected.fromLine + 1 },
            (_, i) => expected.fromLine + i,
          )
        : [],
    );
  }
});
