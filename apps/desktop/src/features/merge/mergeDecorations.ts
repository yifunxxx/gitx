import { presentableDiff } from "@codemirror/merge";
import { RangeSet, type Range, type EditorState } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  ViewPlugin,
  gutter,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import {
  mergeRanges,
  automaticRanges,
  type Span,
  rangePending,
  type MergeChoice,
  type MergeRange,
  type MergeSide,
} from "./mergeDocument";

type Highlight = { from: number; to: number; className: string; compare?: () => string[] };
function highlights(view: EditorView, ranges: readonly Highlight[]) {
  const marks: Range<Decoration>[] = [];
  const seen = new Set<number>();
  for (const visible of view.visibleRanges) {
    for (const range of ranges) {
      if (range.to < visible.from || range.from > visible.to) continue;
      if (range.from === range.to) {
        const line = view.state.doc.lineAt(range.from);
        marks.push(
          Decoration.line({ class: "cm-merge-empty " + range.className + "-empty" }).range(
            line.from,
          ),
        );
        continue;
      }
      if (range.compare && range.to - range.from < 40000) {
        const text = view.state.sliceDoc(range.from, range.to);
        for (const other of range.compare()) {
          if (other.length > 40000 || other === text) continue;
          for (const part of presentableDiff(text, other, { scanLimit: 300 })) {
            if (part.toA > part.fromA)
              marks.push(
                Decoration.mark({ class: "cm-merge-word" }).range(
                  range.from + part.fromA,
                  range.from + part.toA,
                ),
              );
          }
        }
      }
      let line = view.state.doc.lineAt(
        Math.min(view.state.doc.length, Math.max(range.from, visible.from)),
      );
      const end = Math.min(visible.to, Math.max(range.from, range.to - 1));
      while (line.from <= end) {
        if (!seen.has(line.from)) {
          marks.push(Decoration.line({ class: range.className }).range(line.from));
          seen.add(line.from);
        }
        if (line.number === view.state.doc.lines) break;
        line = view.state.doc.line(line.number + 1);
      }
    }
  }
  return Decoration.set(marks, true);
}
function highlightPlugin(ranges: (view: EditorView) => readonly Highlight[]) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = highlights(view, ranges(view));
      }
      update(update: ViewUpdate) {
        if (
          update.docChanged ||
          update.viewportChanged ||
          update.transactions.some((tr) => tr.effects.length)
        )
          this.decorations = highlights(update.view, ranges(update.view));
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
}
export function resultHighlights(
  left: EditorState,
  right: EditorState,
  ours: Span[],
  theirs: Span[],
) {
  return highlightPlugin((view) => [
    ...view.state.field(automaticRanges).map((r) => ({ ...r, className: "cm-merge-auto" })),
    ...view.state.field(mergeRanges).map((r) => ({
      from: r.from,
      to: r.to,
      compare: () => {
        const a = ours[r.index]!,
          b = theirs[r.index]!;
        return [left.sliceDoc(a.from, a.to), right.sliceDoc(b.from, b.to)];
      },
      className: r.manual
        ? "cm-merge-manual"
        : rangePending(r)
          ? "cm-merge-pending"
          : "cm-merge-accepted",
    })),
  ]);
}

type GutterAction = {
  index: number;
  side: MergeSide;
  choice: MergeChoice;
  append: boolean;
  disabled: boolean;
  acceptLabel: string;
  ignoreLabel: string;
};
class Actions extends GutterMarker {
  constructor(
    readonly actions: GutterAction[],
    readonly run: (
      index: number,
      side: MergeSide,
      choice: "accept" | "ignore",
      exclusive: boolean,
    ) => void,
  ) {
    super();
  }
  toDOM(view: EditorView) {
    const wrap = view.dom.ownerDocument.createElement("span");
    wrap.className = "merge-actions";
    for (const action of this.actions) {
      // Both arrows sit next to the result. Keep keyboard order in sync with the icons.
      const choices = action.side === "ours"
        ? (["ignore", "accept"] as const)
        : (["accept", "ignore"] as const);
      for (const choice of choices) {
        const button = view.dom.ownerDocument.createElement("button");
        button.type = "button";
        button.className = "merge-action";
        button.dataset.mergeBlock = String(action.index);
        button.dataset.mergeSide = action.side;
        button.dataset.mergeChoice = choice;
        button.dataset.decided = action.choice;
        button.textContent =
          choice === "ignore"
            ? "×"
            : action.choice === "accept"
              ? "✓"
              : action.side === "ours"
                ? action.append
                  ? "↘"
                  : "→"
                : action.append
                  ? "↙"
                  : "←";
        button.title = choice === "accept" ? action.acceptLabel : action.ignoreLabel;
        button.setAttribute("aria-label", button.title);
        button.disabled = action.disabled || action.choice !== "pending";
        button.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.run(action.index, action.side, choice, event.ctrlKey || event.metaKey);
        });
        wrap.append(button);
      }
    }
    return wrap;
  }
}
class Spacer extends GutterMarker {
  toDOM(view: EditorView) {
    const span = view.dom.ownerDocument.createElement("span");
    span.style.cssText = "display:inline-block;width:46px;height:22px";
    return span;
  }
}
// CodeMirror normally hides gutters from assistive technology. These gutters
// contain real controls, so expose them while keeping decorative numbers hidden.
const accessibleActions = ViewPlugin.fromClass(
  class {
    constructor(view: EditorView) {
      view.requestMeasure({
        read: () => view.dom.querySelector(".cm-merge-actions"),
        write: (actions) => {
          const container = actions?.parentElement;
          if (!container?.classList.contains("cm-gutters")) return;
          container.removeAttribute("aria-hidden");
          for (const child of container.children)
            if (child !== actions) child.setAttribute("aria-hidden", "true");
        },
      });
    }
  },
);
export function sourceDecorations(
  state: EditorState,
  opposite: EditorState,
  otherPositions: Span[],
  automatic: ReadonlySet<number>,
  positions: readonly { index: number; from: number; to: number }[],
  ranges: readonly MergeRange[],
  side: MergeSide,
  disabled: boolean,
  label: (index: number, side: MergeSide, choice: "accept" | "ignore") => string,
  run: (index: number, side: MergeSide, choice: "accept" | "ignore", exclusive: boolean) => void,
) {
  const byIndex = new Map(ranges.map((r) => [r.index, r]));
  const markers = new Map<number, GutterAction[]>();
  const colored: Highlight[] = [];
  for (const pos of positions) {
    const range = byIndex.get(pos.index);
    if (!range) {
      if (automatic.has(pos.index)) colored.push({ ...pos, className: "cm-merge-auto" });
      continue;
    }
    const anchor = state.doc.lineAt(Math.min(pos.from, state.doc.length)).from;
    const group = markers.get(anchor) ?? [];
    group.push({
      index: pos.index,
      side,
      choice: range[side],
      append: range.order.length > 0,
      disabled: disabled || range.manual,
      acceptLabel: label(pos.index, side, "accept"),
      ignoreLabel: label(pos.index, side, "ignore"),
    });
    markers.set(anchor, group);
    colored.push({
      ...pos,
      compare: () => {
        const other = otherPositions[pos.index]!;
        return [opposite.sliceDoc(other.from, other.to)];
      },
      className: range.manual
        ? "cm-merge-manual"
        : range[side] === "accept"
          ? "cm-merge-accepted"
          : range[side] === "ignore"
            ? "cm-merge-ignored"
            : side === "ours"
              ? "cm-merge-left"
              : "cm-merge-right",
    });
  }
  const set = RangeSet.of(
    [...markers].map(([pos, actions]) => new Actions(actions, run).range(pos)),
    true,
  );
  return [
    accessibleActions,
    highlightPlugin(() => colored),
    gutter({
      class: "cm-merge-actions",
      side: side === "ours" ? "after" : "before",
      markers: () => set,
      initialSpacer: () => new Spacer(),
    }),
  ];
}
