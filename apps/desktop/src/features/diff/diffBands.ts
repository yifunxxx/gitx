import type { DiffHunk } from "@/lib/backend";
import type { EditorView } from "@codemirror/view";

// Zero-based boundaries, with a zero-length side for an insertion/deletion.
export type ChangeBand = { left: number; right: number; removed: number; added: number };

export function changeBands(hunks: DiffHunk[], collapsed: boolean): ChangeBand[] {
  const bands: ChangeBand[] = [];
  let row = 0;
  for (const h of hunks) {
    // In unified patches a zero-count start denotes the preceding line.
    let left = h.oldStart - (h.oldLines ? 1 : 0);
    let right = h.newStart - (h.newLines ? 1 : 0);
    let removed = 0,
      added = 0;
    function flush() {
      if (!removed && !added) return;
      bands.push({ left: collapsed ? row : left, right: collapsed ? row : right, removed, added });
      row += Math.max(removed, added);
      left += removed;
      right += added;
      removed = added = 0;
    }
    for (const raw of h.lines) {
      if (raw[0] === "-") removed++;
      else if (raw[0] === "+") added++;
      else if (raw[0] === " ") {
        flush();
        left++;
        right++;
        row++;
      }
    }
    flush();
    row++; // collapsed separator
  }
  return bands;
}

function boundary(view: EditorView, origin: number) {
  const doc = view.state.doc;
  return (line: number) =>
    origin +
    (line >= doc.lines
      ? view.lineBlockAt(doc.length).bottom
      : view.lineBlockAt(doc.line(Math.max(1, line + 1)).from).top);
}

export function visibleBands(
  bands: ChangeBand[],
  left: EditorView,
  right: EditorView,
  top: number,
  width: number,
  gutter: number,
) {
  const height = Math.min(left.scrollDOM.clientHeight, right.scrollDOM.clientHeight);
  const a = boundary(left, left.documentTop - top);
  const b = boundary(right, right.documentTop - top);
  // Skip changes above both viewports without measuring the entire file on scroll.
  let lo = 0,
    hi = bands.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const r = bands[mid]!;
    if (Math.max(a(r.left + r.removed), b(r.right + r.added)) < 0) lo = mid + 1;
    else hi = mid;
  }
  const paths = [];
  const x = width / 2;
  for (let i = lo; i < bands.length; i++) {
    const r = bands[i]!;
    const l1 = a(r.left),
      r1 = b(r.right);
    if (Math.min(l1, r1) > height) break;
    const l2 = a(r.left + r.removed),
      r2 = b(r.right + r.added);
    paths.push({
      index: i,
      continuation: `M${width} ${r1} h${gutter} V${r2} h-${gutter} Z`,
      kind: !r.removed ? "insert" : !r.added ? "delete" : "modify",
      path: `M0 ${l1} C${x} ${l1} ${x} ${r1} ${width} ${r1} V${r2} C${x} ${r2} ${x} ${l2} 0 ${l2} Z`,
    });
  }
  return paths;
}
