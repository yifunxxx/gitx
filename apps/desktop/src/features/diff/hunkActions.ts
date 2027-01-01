import { RangeSet, type EditorState } from "@codemirror/state";
import { GutterMarker, ViewPlugin, gutter, type EditorView } from "@codemirror/view";
import type { DiffHunk } from "@/lib/backend";
import { hunkActionTheme } from "@/features/editor/editorThemes";
import { newSideOffset } from "./expandedDiff";

export type HunkAction = "stage" | "unstage" | "revert" | "changelist";
export type HunkAnchor = { index: number; line: number };
export type HunkControl = {
  action: HunkAction;
  label: string;
  labels?: Record<number, string>;
  disabled?: boolean;
  arrow?: boolean;
};

/** Toggling busy replaces the gutter buttons. After a cancelled dialog, find
 * the same action in the original editor without displacing a new focus. */
export function rememberHunkFocus(index: number, action: HunkAction) {
  const selector = `button[data-hunk-index="${index}"][data-hunk-action="${action}"]`;
  const focused = document.activeElement;
  if (!focused?.matches(selector)) return;
  const editor = focused.closest(".cm-editor");
  if (!editor) return;
  return () => {
    const doc = editor.ownerDocument;
    // During the exit animation the retired dialog can still own focus.
    const active = doc.activeElement;
    if (!editor.isConnected || doc.querySelector("[data-dialog-host]:not([inert])")) return;
    if (active !== doc.body && !active?.closest("[data-dialog-host][inert]")) return;
    editor.querySelector<HTMLButtonElement>(`${selector}:enabled`)?.focus({ preventScroll: true });
  };
}

/** Use the same glyph in the gutter and its non-interactive legend. */
export function hunkActionPath(control: HunkControl): string {
  switch (control.action) {
    case "changelist":
      return "M4 5h12M4 10h12M4 15h6m5 1 3 3 3-3";
    case "stage":
      return "M12 5v14M5 12h14";
    case "unstage":
      return "M5 12h14";
    case "revert":
      return control.arrow ? "M5 12h14m-6-6 6 6-6 6" : "M9 4 4 9l5 5M4 9h10a6 6 0 0 1 0 12";
  }
}

/** Place controls beside the first changed row, after leading context. */
export function changedHunkAnchors(hunks: DiffHunk[]): HunkAnchor[] {
  return hunks.map((hunk) => {
    let line = Math.max(1, hunk.newStart);
    for (const text of hunk.lines) {
      if (!text.startsWith(" ")) break;
      line++;
    }
    return { index: hunk.index, line };
  });
}

/** Expanded unified documents add deleted rows before later original hunks. */
export function unifiedHunkAnchors(hunks: DiffHunk[], expanded: boolean, atChange = false): HunkAnchor[] {
  let row = expanded ? 2 : 1;
  let cursor = 0;
  return hunks.map((hunk) => {
    const start = newSideOffset(hunk);
    if (expanded) row += Math.max(0, start - cursor);
    const offset = atChange ? (expanded ? 0 : 1) + Math.max(0,
      hunk.lines.findIndex(line => line.startsWith("+") || line.startsWith("-"))) : 0;
    const anchor = { index: hunk.index, line: row + offset };
    row += hunk.lines.length + (expanded ? 0 : 1);
    cursor = start + hunk.newLines;
    return anchor;
  });
}

class Actions extends GutterMarker {
  constructor(
    readonly indexes: number[],
    readonly controls: HunkControl[],
    readonly disabled: boolean,
    readonly run: (index: number, action: HunkAction) => void,
  ) {
    super();
  }
  toDOM(view: EditorView) {
    const wrap = view.dom.ownerDocument.createElement("span");
    wrap.className = "diff-hunk-actions";
    for (const index of this.indexes)
      for (const control of this.controls) {
        const button = view.dom.ownerDocument.createElement("button");
        button.type = "button";
        button.className = "diff-hunk-action";
        button.dataset.hunkIndex = String(index);
        button.dataset.hunkAction = control.action;
        const svg = view.dom.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("width", "14");
        svg.setAttribute("height", "14");
        svg.setAttribute("aria-hidden", "true");
        const path = view.dom.ownerDocument.createElementNS(svg.namespaceURI, "path");
        path.setAttribute("d", hunkActionPath(control));
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", "currentColor");
        path.setAttribute("stroke-width", "1.8");
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
        svg.append(path);
        button.append(svg);
        if (control.action === "changelist") button.classList.add("diff-hunk-list");
        button.title = `${control.label}${control.labels?.[index] ? `: ${control.labels[index]}` : ""} (${index + 1})`;
        button.setAttribute("aria-label", button.title);
        button.disabled = this.disabled || !!control.disabled;
        button.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (button.disabled || !view.dom.contains(button)) return;
          this.run(index, control.action);
        });
        if (control.action === "changelist" && control.labels?.[index]) {
          button.classList.add("diff-hunk-owned");
          const owner = view.dom.ownerDocument.createElement("span");
          owner.className = "diff-hunk-owner";
          owner.textContent = control.labels[index];
          owner.setAttribute("aria-hidden", "true");
          button.append(owner);
        }
        wrap.append(button);
      }
    return wrap;
  }
}

// These gutters contain keyboard controls, unlike decorative line numbers.
const accessibleHunks = ViewPlugin.fromClass(
  class {
    constructor(view: EditorView) {
      view.requestMeasure({
        read: () => view.dom.querySelector(".cm-diff-hunk-gutter"),
        write: (actions) => {
          const parent = actions?.parentElement;
          if (!parent?.classList.contains("cm-gutters")) return;
          parent.removeAttribute("aria-hidden");
          for (const child of parent.children) {
            if (child !== actions) child.setAttribute("aria-hidden", "true");
          }
        },
      });
    }
  },
);

export function hunkActionGutter(
  state: EditorState,
  anchors: HunkAnchor[],
  controls: HunkControl[],
  disabled: boolean,
  run: (index: number, action: HunkAction) => void,
) {
  if (!controls.length) return [];
  const positions = new Map<number, number[]>();
  for (const anchor of anchors) {
    const pos = state.doc.line(Math.max(1, Math.min(state.doc.lines, anchor.line))).from;
    const indexes = positions.get(pos) ?? [];
    indexes.push(anchor.index);
    positions.set(pos, indexes);
  }
  const markers = RangeSet.of(
    [...positions].map(([pos, indexes]) =>
      new Actions(indexes, controls, disabled, run).range(pos),
    ),
    true,
  );
  return [hunkActionTheme, accessibleHunks, gutter({ class: "cm-diff-hunk-gutter", markers: () => markers })];
}
