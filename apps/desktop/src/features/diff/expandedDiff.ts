import type { DiffHunk } from "@/lib/backend";
import { normalizeEolForDisplay } from "./diffPaint";

function lines(text: string): string[] {
  const normalized = normalizeEolForDisplay(text);
  if (!normalized) return [];
  const result = normalized.split("\n");
  if (normalized.endsWith("\n")) result.pop();
  return result;
}

type UnifiedHunk = DiffHunk & { originalNumbers?: number[] };

// Expanded context comes from the new file. Pair shared blank rows, leave
// extra ones unnumbered on the old side and skip omitted old blank rows.
function originalLineMap(body: string[], before: string[]): number[] {
  const blank = /^\p{White_Space}*$/u;
  const map = [0];
  let old = 0;
  for (const row of body) {
    if (row.startsWith("+") || row.startsWith("\\")) {
      map.push(0);
    } else if (blank.test(row)) {
      map.push(old < before.length && blank.test(before[old]!) ? ++old : 0);
    } else {
      while (old < before.length && blank.test(before[old]!)) old++;
      map.push(old < before.length ? ++old : 0);
    }
  }
  return map;
}

/** Map patch rows to one side of the file. Headers and EOF notes have no number. */
export function unifiedLineMap(hunks: UnifiedHunk[], side: "old" | "new" = "new"): number[] {
  if (side === "old" && hunks.length === 1 && hunks[0]?.originalNumbers) {
    return hunks[0].originalNumbers;
  }
  const map: number[] = [];
  const prefix = side === "old" ? "-" : "+";
  for (const hunk of hunks) {
    map.push(0);
    let next = side === "old" ? hunk.oldStart : hunk.newStart;
    for (const line of hunk.lines) {
      map.push(line.startsWith(" ") || line.startsWith(prefix) ? next++ : 0);
    }
  }
  return map;
}

/** Keep both columns aligned as the viewport moves between distant hunks. */
export function unifiedLineFormatter(hunks: DiffHunk[], current = unifiedLineMap(hunks)) {
  const previous = unifiedLineMap(hunks, "old");
  let oldMax = 0;
  let newMax = 0;
  for (const h of hunks) {
    oldMax = Math.max(oldMax, h.oldStart + h.oldLines - 1);
    newMax = Math.max(newMax, h.newStart + h.newLines - 1);
  }
  const widthBefore = String(oldMax).length;
  const widthAfter = String(newMax).length;
  // CodeMirror requests a spacer and the visible rows only. Preserve empty
  // cells with non-breaking spaces, without adding text to the document.
  const cell = (value: number | undefined, width: number) =>
    (value ? String(value) : "").padStart(width, "\u00a0");
  return (row: number) =>
    cell(previous[row - 1], widthBefore) + "\u00a0\u00a0" + cell(current[row - 1], widthAfter);
}

/** A zero-length new side already counts the lines before the deletion. */
export function newSideOffset(hunk: DiffHunk) {
  return Math.max(0, hunk.newStart - (hunk.newLines ? 1 : 0));
}

/** Fill the omitted context with right-side text, retaining the original edits. */
export function expandUnifiedHunks(
  hunks: DiffHunk[],
  left: string,
  right: string,
  ignoreEmptyLines = false,
): UnifiedHunk[] {
  const before = lines(left);
  const after = lines(right);
  const body: string[] = [];
  let cursor = 0;
  for (const hunk of hunks) {
    const start = Math.min(after.length, newSideOffset(hunk));
    for (; cursor < start; cursor++) body.push(` ${after[cursor]}`);
    for (const line of hunk.lines) body.push(line);
    cursor = start + hunk.newLines;
  }
  for (; cursor < after.length; cursor++) body.push(` ${after[cursor]}`);
  if (!body.length) return [];
  return [{
    index: 0,
    header: `@@ -${before.length ? 1 : 0},${before.length} +${after.length ? 1 : 0},${after.length} @@`,
    oldStart: before.length ? 1 : 0, oldLines: before.length,
    newStart: after.length ? 1 : 0, newLines: after.length,
    lines: body,
    ...(ignoreEmptyLines ? { originalNumbers: originalLineMap(body, before) } : {}),
  }];
}
