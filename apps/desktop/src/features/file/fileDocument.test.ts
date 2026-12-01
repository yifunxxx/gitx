import { expect, it } from "vitest";
import { EditorState, Transaction } from "@codemirror/state";
import { history, isolateHistory, redo, undo } from "@codemirror/commands";
import { watch } from "vue";
import {
  parseSource,
  sourceExtensions,
  sourceSnapshot,
  sourceText,
} from "@/components/common/preservedText";
import { FileDocument } from "./fileDocument";

function state(text: string) {
  const source = parseSource(text);
  return EditorState.create({ doc: source.doc, extensions: [sourceExtensions(source), history()] });
}

it("compares source bytes exactly across different tree shapes and separator styles", () => {
  const samples = [
    "",
    "\uFEFF",
    "a\nb\n",
    "a\r\nb\r\n",
    "a\rb\r",
    "a\r\nb\nc\r",
    "a\nb\r\nc\r",
    "😀\r\n中\n",
  ];
  for (const a of samples)
    for (const b of samples) {
      const left = sourceSnapshot(state(a)),
        right = sourceSnapshot(state(b));
      expect(left.eq(right), JSON.stringify([a, b])).toBe(a === b);
      expect(left.text).toBe(a);
      expect(right.text).toBe(b);
    }
});

it("matches full serialization through edits, history and changes of saved baseline", () => {
  const document = new FileDocument();
  document.text = document.baseline = "\uFEFFa\r\nb\nc\rd\r\n";
  let saved = document.baseline;
  const editor = {
    state: state(saved),
    dispatch(transaction: Transaction) {
      editor.state = transaction.state;
      document.update(sourceSnapshot(editor.state));
    },
  };
  document.attach(sourceSnapshot(editor.state));
  let seed = 208;
  const random = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % limit;
  };
  for (let i = 0; i < 200; i++) {
    if (i % 7 === 0) undo(editor);
    else if (i % 11 === 0) redo(editor);
    else {
      const from = random(editor.state.doc.length + 1);
      const to = Math.min(editor.state.doc.length, from + random(4));
      editor.dispatch(
        editor.state.update({
          changes: { from, to, insert: ["", "x", "中", "\n", "a\nb", "\uFEFF"][random(6)]! },
          annotations: isolateHistory.of("full"),
        }),
      );
    }
    const actual = sourceText(editor.state);
    expect(document.dirty, `step ${i}`).toBe(actual !== saved);
    expect(document.text).toBe(actual);
    if (i % 13 === 0) {
      document.savedAs(document.capture());
      saved = actual;
      expect(document.dirty).toBe(false);
    }
    expect(document.baseline).toBe(saved);
  }
});

it("keeps reactive string reads current without exposing snapshot objects", () => {
  const document = new FileDocument();
  document.text = document.baseline = "initial\r\n";
  const values: string[] = [];
  const stop = watch(
    () => document.text,
    (text) => values.push(text),
    { flush: "sync" },
  );
  const initial = state(document.text);
  document.attach(sourceSnapshot(initial));
  document.update(
    sourceSnapshot(initial.update({ changes: { from: 0, to: 7, insert: "latest" } }).state),
  );
  expect(values).toEqual(["latest\r\n"]);
  expect(document.dirty).toBe(true);
  document.text = "initial\r\n";
  expect(document.dirty).toBe(false);
  expect(values).toEqual(["latest\r\n", "initial\r\n"]);
  stop();
});

it("retains only text and line-ending trees in snapshots", () => {
  const snapshot = sourceSnapshot(state("a\r\nb\n"));
  expect(Object.values(snapshot).some((value) => value instanceof EditorState)).toBe(false);
  expect(snapshot.text).toBe("a\r\nb\n");
});
