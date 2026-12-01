import { afterEach, expect, it } from "vitest";
import { EditorSelection, EditorState, StateEffect } from "@codemirror/state";
import { EditorView, type Command } from "@codemirror/view";
import {
  copyLineDown,
  copyLineUp,
  deleteLine,
  moveLineDown,
  moveLineUp,
  redo,
  undo,
} from "@codemirror/commands";
import { createFileEditorState } from "@/features/file/fileEditorState";
import { sourceText } from "@/components/common/preservedText";
import {
  copyFileLineDown,
  copyFileLineUp,
  deleteFileLine,
  moveFileLineDown,
  moveFileLineUp,
} from "./fileLineCommands";

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});
function editor(text: string, ranges: [number, number][], mainIndex = 0) {
  const state = createFileEditorState(text);
  const view = new EditorView({
    parent: document.body,
    state: state.update({
      selection: EditorSelection.create(
        ranges.map(([anchor, head]) => EditorSelection.range(anchor, head)),
        mainIndex,
      ),
    }).state,
  });
  views.push(view);
  return view;
}
const commands: [string, Command, Command][] = [
  ["move up", moveFileLineUp, moveLineUp],
  ["move down", moveFileLineDown, moveLineDown],
  ["copy up", copyFileLineUp, copyLineUp],
  ["copy down", copyFileLineDown, copyLineDown],
  ["delete", deleteFileLine, deleteLine],
];

it.each(commands)(
  "%s preserves only the leading BOM across line selections and matches BOM-free behavior",
  (_name, command, ordinary) => {
    const cases: { text: string; ranges: [number, number][]; main?: number }[] = [
      { text: "alpha\nbeta\ngamma", ranges: [[0, 0]] },
      { text: "alpha\nbeta\ngamma", ranges: [[6, 6]] },
      { text: "alpha\nbeta\ngamma", ranges: [[11, 0]] },
      {
        text: "alpha\nbeta\ngamma",
        ranges: [
          [0, 0],
          [12, 12],
        ],
        main: 0,
      },
      { text: "alpha\nbeta\ngamma", ranges: [[0, 16]] },
      // Multiple ranges at boundaries use the fixed BOM-free command below;
      // native commands drop them. QA205 independently asserts every range.
      {
        text: "alpha\r\nbeta\ngamma\rtail",
        ranges: [
          [0, 0],
          [12, 12],
        ],
        main: 0,
      },
      { text: "alpha\n\uFEFFbeta\ngamma", ranges: [[6, 7]] },
      { text: "only", ranges: [[0, 4]] },
      { text: "", ranges: [[0, 0]] },
    ];
    for (const item of cases) {
      const expected = editor(item.text, item.ranges, item.main);
      const actual = editor(
        "\uFEFF" + item.text,
        item.ranges.map(([from, to]) => [from + 1, to + 1]),
        item.main,
      );
      const initial = sourceText(actual.state);
      const reference = _name.startsWith("move") && item.ranges.length > 1 ? command : ordinary;
      expect(command(actual), JSON.stringify(item)).toBe(reference(expected));
      expect(sourceText(actual.state), JSON.stringify(item)).toBe(
        "\uFEFF" + sourceText(expected.state),
      );
      expect(
        actual.state.selection.ranges.map((range) => [range.anchor - 1, range.head - 1]),
        JSON.stringify(item),
      ).toEqual(expected.state.selection.ranges.map((range) => [range.anchor, range.head]));
      const changed = sourceText(actual.state);
      if (changed !== initial) {
        expect(undo(actual)).toBe(true);
        expect(sourceText(actual.state)).toBe(initial);
        expect(redo(actual)).toBe(true);
        expect(sourceText(actual.state)).toBe(changed);
      }
    }
  },
);

it("keeps writing commands disabled on a read-only BOM document", () => {
  const view = editor("\uFEFFalpha\nbeta", [[1, 1]]);
  view.dispatch({ effects: StateEffect.appendConfig.of(EditorState.readOnly.of(true)) });
  const state = view.state;
  for (const [, command] of commands) {
    expect(command(view)).toBe(false);
    expect(view.state).toBe(state);
  }
});

it("does not flatten the entire BOM document to move one line", () => {
  const text = "\uFEFFalpha\nbeta\n" + "tail\n".repeat(100000);
  const view = editor(text, [[2, 2]]);
  const doc = view.state.doc;
  const original = doc.toString;
  doc.toString = () => {
    throw new Error("must not flatten the entire document");
  };
  try {
    expect(moveFileLineDown(view)).toBe(true);
    expect(view.state.doc.sliceString(0, 12)).toBe("\uFEFFbeta\nalpha\n");
  } finally {
    doc.toString = original;
  }
});
