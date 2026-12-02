import { EditorState } from "@codemirror/state";
import { Direction, EditorView } from "@codemirror/view";
import { afterEach, expect, it, vi } from "vitest";

let view: EditorView;
afterEach(() => {
  view?.destroy();
  vi.restoreAllMocks();
});

function offscreenLine(direction: Direction) {
  const text = "\tabcdefghijklmnopqrstuvwxyz";
  view = new EditorView({
    state: EditorState.create({
      doc: Array(200).fill(text).join("\n"),
      extensions: EditorState.tabSize.of(4),
    }),
    parent: document.body,
  });
  const target = view.state.doc.line(100);
  const block = view.lineBlockAt(target.from);
  // jsdom supplies no text layout. Model a scaled editor with a gutter and padded lines.
  vi.spyOn(view, "elementAtHeight").mockReturnValue(block);
  vi.spyOn(view, "viewport", "get").mockReturnValue({ from: 0, to: view.state.doc.line(3).to });
  vi.spyOn(view, "textDirectionAt").mockReturnValue(direction);
  vi.spyOn(view, "scaleX", "get").mockReturnValue(1.5);
  vi.spyOn(view, "defaultCharacterWidth", "get").mockReturnValue(12);
  vi.spyOn(view.contentDOM, "getBoundingClientRect").mockReturnValue(new DOMRect(90, 0, 520, 3000));
  const line = view.contentDOM.querySelector<HTMLElement>(".cm-line")!;
  line.style.padding = "0 4px 0 6px";
  vi.spyOn(line, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 500, 24));
  return { target, y: block.top + block.height / 2 };
}

it.each([
  [Direction.LTR, 109, 0], // Actual start of the text, after padding.
  [Direction.LTR, 157, 1], // Four columns occupy one tab character.
  [Direction.LTR, 205, 5],
  [Direction.RTL, 594, 0],
  [Direction.RTL, 498, 5],
])(
  "maps a point beyond the rendered lines to its text column (direction %i, x %i)",
  (direction, x, offset) => {
    const { target, y } = offscreenLine(direction);
    expect(view.posAtCoords({ x, y })).toBeNull();
    expect(view.posAtCoords({ x, y }, false)).toBe(target.from + offset);
  },
);
