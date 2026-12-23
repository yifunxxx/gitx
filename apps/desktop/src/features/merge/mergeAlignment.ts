import type { EditorState, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { automaticRanges, mergeRanges, type Span } from "./mergeDocument";

export type Triple<T> = [T, T, T];
export type Row = { index: number; spans: Triple<Span>; lines: Triple<[number, number]> };

function lines(doc: Text, span: Span): [number, number] {
  const start = doc.lineAt(span.from).number - 1;
  return [start, span.from === span.to ? start : doc.lineAt(span.to - 1).number];
}
export function alignment(states: Triple<EditorState>, left: Span[], right: Span[]): Row[] {
  const result = states[1];
  const changed = [...result.field(mergeRanges), ...result.field(automaticRanges)].sort(
    (a, b) => a.index - b.index,
  );
  return changed.map((r) => {
    const spans: Triple<Span> = [left[r.index]!, r, right[r.index]!];
    return {
      index: r.index,
      spans,
      lines: spans.map((s, i) => lines(states[i]!.doc, s)) as Row["lines"],
    };
  });
}

// Map a fractional viewport line through both edges of each change. A deletion
// has two edges at the same line. Beyond it, use the following unchanged text.
export function transfer(rows: Row[], from: number, to: number, line: number, ends: number[]) {
  let a = 0,
    b = 0;
  for (const row of rows) {
    for (const edge of [0, 1] as const) {
      const x = Math.max(a, row.lines[from]![edge]),
        y = Math.max(b, row.lines[to]![edge]);
      if (line < x) return a === b && x === y ? line : b + ((line - a) * (y - b)) / (x - a);
      a = x;
      b = y;
    }
  }
  const length = ends[from]! - a;
  return length > 0 && line < ends[from]!
    ? b + ((line - a) * (ends[to]! - b)) / length
    : b + line - a;
}

export type Ribbon = { index: number; path: string; status: string };
export function bindMergeScroll(
  views: Triple<EditorView>,
  rows: () => Row[],
  linked: () => boolean,
  status: (index: number, side: number) => string,
  paint: (paths: Ribbon[][]) => void,
) {
  const panes = views.map((v) => v.scrollDOM);
  const last = panes.map((p) => ({ x: p.scrollLeft, y: p.scrollTop }));
  let frame = 0,
    settle = 0;
  function draw() {
    frame = 0;
    const paths: Ribbon[][] = [[], []];
    const origins = views.map((v) => v.documentTop - v.scrollDOM.getBoundingClientRect().top);
    const heights = views.map((v) => v.defaultLineHeight);
    const height = panes[1]!.clientHeight;
    for (const row of rows()) {
      for (const side of [0, 1]) {
        const [a, b] = row.lines[side]!,
          [c, d] = row.lines[side + 1]!;
        const y1 = origins[side]! + a * heights[side]!,
          y2 = origins[side]! + b * heights[side]!;
        const y3 = origins[side + 1]! + c * heights[side + 1]!,
          y4 = origins[side + 1]! + d * heights[side + 1]!;
        if (Math.min(y1, y3) > height || Math.max(y2, y4) < 0) continue;
        const color = status(row.index, side);
        if (!color) continue;
        paths[side]!.push({
          index: row.index,
          status: color,
          path: `M0 ${y1} C12 ${y1} 12 ${y3} 24 ${y3} L24 ${y4} C12 ${y4} 12 ${y2} 0 ${y2} Z`,
        });
      }
    }
    paint(paths);
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function sync(i: number, vertical: boolean, horizontal: boolean) {
    const p = panes[i]!;
    const anchor = p.clientHeight / 3;
    // All three panes share fixed line metrics. Reconfiguring a side gutter
    // temporarily resets that side's height oracle to an unmeasured estimate.
    const height = views[1].defaultLineHeight;
    const line = (p.scrollTop + anchor - views[1].documentPadding.top) / height;
    const ends = views.map((v) => v.state.doc.lines);
    panes.forEach((other, j) => {
      if (j === i) return;
      if (vertical) {
        const mapped = transfer(rows(), i, j, line, ends);
        other.scrollTop = mapped === line ? p.scrollTop : p.scrollTop + (mapped - line) * height;
      }
      if (horizontal) other.scrollLeft = p.scrollLeft;
      last[j] = { x: other.scrollLeft, y: other.scrollTop };
    });
  }
  // A gutter rebuild can re-anchor either read-only view asynchronously.
  // After an edit, only a fresh gesture may transfer ownership to a side.
  let resultOwnsScroll = false;
  const gesture = () => {
    resultOwnsScroll = false;
  };
  const gestures = ["wheel", "pointerdown", "keydown", "touchstart"] as const;
  const listeners = panes.map((p, i) => {
    const listen = () => {
      const previous = last[i]!,
        x = p.scrollLeft,
        y = p.scrollTop;
      if (linked() && resultOwnsScroll && i !== 1 && y !== previous.y) {
        p.scrollTop = previous.y;
        previous.y = p.scrollTop;
        schedule();
        return;
      }
      last[i] = { x, y };
      if (linked() && (x !== previous.x || y !== previous.y))
        sync(i, y !== previous.y, x !== previous.x);
      schedule();
    };
    if (i !== 1)
      for (const event of gestures)
        p.addEventListener(event, gesture, { capture: true, passive: true });
    p.addEventListener("scroll", listen, { passive: true });
    return listen;
  });
  const resize = new ResizeObserver(schedule);
  panes.forEach((p) => resize.observe(p));
  schedule();
  return {
    refresh() {
      resultOwnsScroll = linked();
      if (linked()) {
        sync(1, true, false);
        cancelAnimationFrame(settle);
        settle = requestAnimationFrame(() => {
          if (resultOwnsScroll && linked()) sync(1, true, false);
          schedule();
        });
      }
      schedule();
    },
    reveal(row: Row) {
      panes.forEach((p, i) => {
        const [start] = row.lines[i]!;
        const h = views[i]!.defaultLineHeight;
        const margin = Math.max(h, p.clientHeight / 3);
        p.scrollTop = Math.max(0, start * h + views[i]!.documentPadding.top - margin);
        last[i]!.y = p.scrollTop;
      });
      schedule();
    },
    destroy() {
      panes.forEach((p, i) => p.removeEventListener("scroll", listeners[i]!));
      panes.forEach((p) => {
        for (const event of gestures) p.removeEventListener(event, gesture, true);
      });
      resize.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(settle);
    },
  };
}
