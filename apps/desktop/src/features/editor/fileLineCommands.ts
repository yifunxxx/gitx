import {
  EditorSelection,
  EditorState,
  Transaction,
  type ChangeSpec,
  type SelectionRange,
  type StateCommand,
} from "@codemirror/state";
import type { Command, EditorView } from "@codemirror/view";
import { copyLineDown, copyLineUp, deleteLine } from "@codemirror/commands";

const hasBom = (state: EditorState) => state.doc.sliceString(0, 1) === "\uFEFF";
const shiftRange = (range: SelectionRange, offset: number) =>
  EditorSelection.range(Math.max(0, range.anchor + offset), Math.max(0, range.head + offset));

// A BOM is file metadata, not part of a line to move or duplicate. Run the
// existing state command against a shared text slice without that prefix,
// then apply its changes to the real editor in one undoable transaction.
function preserveBom(command: StateCommand): Command {
  return (view) => {
    const original = view.state;
    if (!hasBom(original)) return command(view);
    const state = EditorState.create({
      doc: original.doc.slice(1),
      selection: EditorSelection.create(
        original.selection.ranges.map((range) => shiftRange(range, -1)),
        original.selection.mainIndex,
      ),
      extensions: [
        EditorState.allowMultipleSelections.of(true),
        EditorState.readOnly.of(original.readOnly),
        EditorState.lineSeparator.of(original.lineBreak),
      ],
    });
    return command({
      state,
      dispatch: (transaction: Transaction) => {
        const changes: ChangeSpec[] = [];
        transaction.changes.iterChanges((from, to, _start, _end, insert) => {
          changes.push({ from: from + 1, to: to + 1, insert });
        });
        view.dispatch({
          changes,
          selection: EditorSelection.create(
            transaction.newSelection.ranges.map((range) => shiftRange(range, 1)),
            transaction.newSelection.mainIndex,
          ),
          scrollIntoView: transaction.scrollIntoView,
          userEvent: transaction.annotation(Transaction.userEvent),
        });
      },
    });
  };
}

function selectedLineBlocks(state: EditorState) {
  const blocks: { from: number; to: number; endLine: number; ranges: SelectionRange[] }[] = [];
  for (const range of state.selection.ranges) {
    const start = state.doc.lineAt(range.from);
    let end = state.doc.lineAt(range.to);
    if (!range.empty && range.to === end.from) end = state.doc.lineAt(range.to - 1);
    const previous = blocks.at(-1);
    if (previous && previous.endLine + 1 >= start.number) {
      previous.to = end.to;
      previous.endLine = end.number;
      previous.ranges.push(range);
    } else blocks.push({ from: start.from, to: end.to, endLine: end.number, ranges: [range] });
  }
  return blocks;
}

function moveFileLines(forward: boolean): StateCommand {
  return ({ state, dispatch }) => {
    if (state.readOnly) return false;
    const changes: ChangeSpec[] = [];
    const ranges: SelectionRange[] = [];
    for (const block of selectedLineBlocks(state)) {
      if (forward ? block.to === state.doc.length : block.from === 0) {
        // Swapping the other blocks preserves their total length. A block at
        // the boundary stays at the same positions, including its primary range.
        ranges.push(...block.ranges);
        continue;
      }
      const neighbor = state.doc.lineAt(forward ? block.to + 1 : block.from - 1);
      const offset = (neighbor.length + 1) * (forward ? 1 : -1);
      if (forward) {
        changes.push(
          { from: block.to, to: neighbor.to },
          { from: block.from, insert: neighbor.text + state.lineBreak },
        );
      } else {
        changes.push(
          { from: neighbor.from, to: block.from },
          { from: block.to, insert: state.lineBreak + neighbor.text },
        );
      }
      for (const range of block.ranges) {
        ranges.push(
          EditorSelection.range(
            Math.min(state.doc.length, range.anchor + offset),
            Math.min(state.doc.length, range.head + offset),
          ),
        );
      }
    }
    if (!changes.length) return false;
    dispatch(
      state.update({
        changes,
        selection: EditorSelection.create(ranges, state.selection.mainIndex),
        scrollIntoView: true,
        userEvent: "move.line",
      }),
    );
    return true;
  };
}

export const moveFileLineUp = preserveBom(moveFileLines(false));
export const moveFileLineDown = preserveBom(moveFileLines(true));
export const copyFileLineUp = preserveBom(copyLineUp);
export const copyFileLineDown = preserveBom(copyLineDown);

export function deleteFileLine(view: EditorView): boolean {
  const { state } = view;
  if (!hasBom(state)) return deleteLine(view);
  if (state.readOnly) return false;
  const changes = state.changes(
    selectedLineBlocks(state).map(({ from, to }) => ({
      // Keep offset zero even when deleting all text or the only line.
      from: from === 0 ? 1 : from - 1,
      to: from === 0 && to < state.doc.length ? to + 1 : to,
    })),
  );
  const ranges = state.selection.ranges.map((range) => {
    let distance: number | undefined;
    if (view.lineWrapping) {
      const block = view.lineBlockAt(range.head),
        position = view.coordsAtPos(range.head, range.assoc || 1);
      if (position)
        distance = block.bottom + view.documentTop - position.bottom + view.defaultLineHeight / 2;
    }
    return view.moveVertically(range, true, distance);
  });
  const selection = EditorSelection.create(ranges, state.selection.mainIndex).map(changes);
  view.dispatch({ changes, selection, scrollIntoView: true, userEvent: "delete.line" });
  return true;
}
