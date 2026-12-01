import { afterEach, expect, it } from "vitest";
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { redo, undo } from "@codemirror/commands";
import { createFileEditorState } from "@/features/file/fileEditorState";
import { sourceText } from "@/components/common/preservedText";
import { moveFileLineDown, moveFileLineUp } from "./fileLineCommands";

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});
function editor(text: string, ranges: [number, number][], mainIndex: number, bom = false) {
  const state = createFileEditorState((bom ? "\uFEFF" : "") + text);
  const offset = Number(bom);
  const view = new EditorView({
    parent: document.body,
    state: state.update({
      selection: EditorSelection.create(
        ranges.map(([anchor, head]) => EditorSelection.range(anchor + offset, head + offset)),
        mainIndex,
      ),
    }).state,
  });
  views.push(view);
  return view;
}
const rangesOf = (view: EditorView, offset = 0) =>
  view.state.selection.ranges.map((range) => [range.anchor - offset, range.head - offset]);

const boundaryCases = [false, true].flatMap((bom) =>
  [0, 1].flatMap((main) => [false, true].map((down) => ({ bom, main, down }))),
);
it.each(boundaryCases)(
  "keeps stationary and moving cursors and the primary range %j",
  ({ bom, main, down }) => {
    const view = editor(
      "alpha\nbeta\ngamma",
      [
        [1, 1],
        [12, 12],
      ],
      main,
      bom,
    );
    const original = view.state.selection;
    const command = down ? moveFileLineDown : moveFileLineUp;
    expect(() => command(view)).not.toThrow();
    const expected = down ? "beta\nalpha\ngamma" : "alpha\ngamma\nbeta";
    expect(sourceText(view.state)).toBe((bom ? "\uFEFF" : "") + expected);
    expect(rangesOf(view, Number(bom))).toEqual(
      down
        ? [
            [6, 6],
            [12, 12],
          ]
        : [
            [1, 1],
            [7, 7],
          ],
    );
    expect(view.state.selection.mainIndex).toBe(main);
    expect(view.state.selection.main).toBeDefined();
    const moved = view.state.selection;
    expect(undo(view)).toBe(true);
    expect(sourceText(view.state)).toBe((bom ? "\uFEFF" : "") + "alpha\nbeta\ngamma");
    expect(view.state.selection.eq(original)).toBe(true);
    expect(redo(view)).toBe(true);
    expect(view.state.selection.eq(moved)).toBe(true);
  },
);

it.each([false, true])("keeps reversed multiline ranges and distant cursors (down=%s)", (down) => {
  const view = editor(
    "one\ntwo\nthree\nfour\nfive\nsix",
    [
      [7, 1],
      [25, 25],
    ],
    1,
  );
  expect(() => (down ? moveFileLineDown : moveFileLineUp)(view)).not.toThrow();
  expect(sourceText(view.state)).toBe(
    down ? "three\none\ntwo\nfour\nfive\nsix" : "one\ntwo\nthree\nfour\nsix\nfive",
  );
  expect(rangesOf(view)).toEqual(
    down
      ? [
          [13, 7],
          [25, 25],
        ]
      : [
          [7, 1],
          [20, 20],
        ],
  );
  expect(view.state.selection.mainIndex).toBe(1);
});

it.each([false, true])(
  "keeps every range when adjacent selections cover the entire document (BOM=%s)",
  (bom) => {
    const view = editor(
      "one\ntwo\nthree",
      [
        [1, 1],
        [5, 5],
        [9, 9],
      ],
      2,
      bom,
    );
    const state = view.state;
    expect(moveFileLineUp(view)).toBe(false);
    expect(moveFileLineDown(view)).toBe(false);
    expect(view.state).toBe(state);
  },
);

it("preserves a selection ending at the next line start and a stationary last-line cursor", () => {
  const view = editor(
    "one\ntwo\nthree\nfour",
    [
      [0, 4],
      [15, 15],
    ],
    1,
  );
  expect(moveFileLineDown(view)).toBe(true);
  expect(sourceText(view.state)).toBe("two\none\nthree\nfour");
  expect(rangesOf(view)).toEqual([
    [4, 8],
    [15, 15],
  ]);
  expect(view.state.selection.mainIndex).toBe(1);
});

it("moves adjacent selected lines as one block without losing multiple ranges on a line", () => {
  const view = editor(
    "one\ntwo\nthree\nfour",
    [
      [4, 4],
      [6, 6],
      [9, 9],
    ],
    1,
  );
  expect(moveFileLineUp(view)).toBe(true);
  expect(sourceText(view.state)).toBe("two\nthree\none\nfour");
  expect(rangesOf(view)).toEqual([
    [0, 0],
    [2, 2],
    [5, 5],
  ]);
  expect(view.state.selection.mainIndex).toBe(1);
});

it("keeps an EOF cursor on a trailing empty line while an earlier block moves down", () => {
  const view = editor(
    "one\ntwo\nthree\n",
    [
      [1, 1],
      [14, 14],
    ],
    1,
  );
  expect(() => moveFileLineDown(view)).not.toThrow();
  expect(sourceText(view.state)).toBe("two\none\nthree\n");
  expect(rangesOf(view)).toEqual([
    [5, 5],
    [14, 14],
  ]);
  expect(view.state.selection.mainIndex).toBe(1);
});
