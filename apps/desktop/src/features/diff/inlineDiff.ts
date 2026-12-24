import { compareWords } from "./wordDiff";
import type { DiffHunk } from "@/lib/backend";

/** Inclusive-exclusive UTF-16 offsets within a line. */
export type CharRange = { from: number; to: number };
export type SideInlineRanges = Map<number, CharRange[]>;
type Line = { side: number; unified: number; text: string };

function* replacementBlocks(hunks: DiffHunk[]) {
  let unified = 0;
  for (const h of hunks) {
    unified++; // hunk header
    let old = h.oldStart, next = h.newStart;
    let deleted: Line[] = [], inserted: Line[] = [];
    for (const raw of h.lines) {
      unified++;
      if (raw[0] === "-") deleted.push({ side: old++, unified, text: raw.slice(1) });
      else if (raw[0] === "+") inserted.push({ side: next++, unified, text: raw.slice(1) });
      else if (raw[0] !== "\\") {
        if (deleted.length && inserted.length) yield { deleted, inserted };
        deleted = [];
        inserted = [];
        old++;
        next++;
      }
    }
    if (deleted.length && inserted.length) yield { deleted, inserted };
  }
}

export function replacementLines(hunks: DiffHunk[], side: "left" | "right" | "unified") {
  const res = new Set<number>();
  for (const { deleted, inserted } of replacementBlocks(hunks)) {
    if (side !== "right") for (const line of deleted) res.add(side === "unified" ? line.unified : line.side);
    if (side !== "left") for (const line of inserted) res.add(side === "unified" ? line.unified : line.side);
  }
  return res;
}

function project(lines: Line[], ranges: CharRange[], output: SideInlineRanges, unified: boolean) {
  let pos = 0, i = 0;
  const shift = unified ? 1 : 0;
  for (const line of lines) {
    const end = pos + line.text.length;
    while (i < ranges.length && ranges[i]!.to <= pos) i++;
    const marks: CharRange[] = [];
    for (let j = i; j < ranges.length && ranges[j]!.from < end; j++) {
      const from = Math.max(pos, ranges[j]!.from), to = Math.min(end, ranges[j]!.to);
      if (from < to) marks.push({ from: from - pos + shift, to: to - pos + shift });
    }
    if (marks.length) output.set(unified ? line.unified : line.side, marks);
    pos = end + 1;
  }
}

function computeRanges(hunks: DiffHunk[], unified: boolean) {
  const left: SideInlineRanges = new Map();
  const right: SideInlineRanges = unified ? left : new Map();
  for (const { deleted, inserted } of replacementBlocks(hunks)) {
    const oldText = deleted.map(line => line.text).join("\n");
    const newText = inserted.map(line => line.text).join("\n");
    // Align the replacement as a whole so a split or joined line can keep
    // matching content across line breaks. Project both sides from one alignment.
    const ranges = charRanges(oldText, newText);
    project(deleted, ranges.left, left, unified);
    project(inserted, ranges.right, right, unified);
  }
  return { left, right };
}

export function computeSideInlineRanges(hunks: DiffHunk[]) { return computeRanges(hunks, false); }
export function computeUnifiedInlineRanges(hunks: DiffHunk[]) { return computeRanges(hunks, true).left; }

export const charRanges = compareWords;
