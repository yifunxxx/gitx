import type { DiffHunk, StagingDiffResult } from "@/lib/backend/bindings";
import { normalizeEolForDisplay } from "./diffPaint";
import { computeSideInlineRanges, type CharRange } from "./inlineDiff";

export type StagingCell = { number: number; text: string; removed: boolean; added: boolean; marks: CharRange[] };
export type StagingRow = [StagingCell | null, StagingCell | null, StagingCell | null];

function fileLines(text: string | null) {
  if (!text) return [];
  const value = normalizeEolForDisplay(text);
  return (value.endsWith("\n") ? value.slice(0, -1) : value).split("\n");
}

// Both pairs use the index as a common axis. Outer-only rows are attached to
// the gap immediately before the corresponding index row.
function alignOuter(hunks: DiffHunk[], centerCount: number, outerCount: number, centerIsRight: boolean) {
  const matched = new Map<number, number>();
  const gaps = new Map<number, number[]>();
  const outerChanges = new Set<number>();
  const centerChanges = new Set<number>();
  let center = 1, outer = 1;
  const gap = (numbers: number[]) => {
    if (numbers.length) gaps.set(center, [...(gaps.get(center) ?? []), ...numbers]);
  };
  const equal = () => { matched.set(center++, outer++); };
  for (const hunk of hunks) {
    const centerStart = centerIsRight ? hunk.newStart : hunk.oldStart;
    const outerStart = centerIsRight ? hunk.oldStart : hunk.newStart;
    const centerLength = centerIsRight ? hunk.newLines : hunk.oldLines;
    const outerLength = centerIsRight ? hunk.oldLines : hunk.newLines;
    const c = centerLength ? centerStart : centerStart + 1;
    const o = outerLength ? outerStart : outerStart + 1;
    while (center < c && outer < o) equal();
    center = Math.max(center, c);
    outer = Math.max(outer, o);
    let changedCenter: number[] = [], changedOuter: number[] = [];
    const flush = () => {
      const common = Math.min(changedCenter.length, changedOuter.length);
      for (let i = 0; i < common; i++) matched.set(changedCenter[i]!, changedOuter[i]!);
      gap(changedOuter.slice(common));
      changedCenter = [];
      changedOuter = [];
    };
    for (const line of hunk.lines) {
      const prefix = line[0];
      if (prefix === " ") { flush(); equal(); }
      else if (prefix === (centerIsRight ? "+" : "-")) { centerChanges.add(center); changedCenter.push(center++); }
      else if (prefix === (centerIsRight ? "-" : "+")) { outerChanges.add(outer); changedOuter.push(outer++); }
    }
    flush();
  }
  while (center <= centerCount && outer <= outerCount) equal();
  if (outer <= outerCount) gap(Array.from({ length: outerCount - outer + 1 }, (_, i) => outer + i));
  return { matched, gaps, outerChanges, centerChanges };
}

export function stagingRows({ headToIndex, indexToLocal }: StagingDiffResult): StagingRow[] {
  const head = fileLines(headToIndex.leftText);
  const index = fileLines(headToIndex.rightText);
  const local = fileLines(indexToLocal.rightText);
  const a = alignOuter(headToIndex.hunks, index.length, head.length, true);
  const b = alignOuter(indexToLocal.hunks, index.length, local.length, false);
  const first = computeSideInlineRanges(headToIndex.hunks);
  const second = computeSideInlineRanges(indexToLocal.hunks);
  const cell = (text: string[], number: number | undefined, removed: boolean, added: boolean, marks: CharRange[] = []): StagingCell | null =>
    number !== undefined && number > 0 && number <= text.length ? { text: text[number - 1]!, number, removed, added, marks } : null;
  const oldCell = (n?: number) => cell(head, n, a.outerChanges.has(n ?? 0), false, first.left.get(n ?? 0));
  const newCell = (n?: number) => cell(local, n, false, b.outerChanges.has(n ?? 0), second.right.get(n ?? 0));
  const rows: StagingRow[] = [];
  for (let n = 1; n <= index.length + 1; n++) {
    const before = a.gaps.get(n) ?? [], after = b.gaps.get(n) ?? [];
    for (let j = 0; j < Math.max(before.length, after.length); j++) rows.push([oldCell(before[j]), null, newCell(after[j])]);
    if (n <= index.length) rows.push([oldCell(a.matched.get(n)), cell(index, n, b.centerChanges.has(n), a.centerChanges.has(n),
      [...(first.right.get(n) ?? []), ...(second.left.get(n) ?? [])]), newCell(b.matched.get(n))]);
  }
  return rows;
}

export function stagingLineParts(cell: StagingCell) {
  const parts: { text: string; marked: boolean }[] = [];
  let pos = 0;
  const marks = [...cell.marks].sort((a, b) => a.from - b.from || a.to - b.to);
  for (let i = 0; i < marks.length; i++) {
    const { from } = marks[i]!;
    let to = marks[i]!.to;
    while (i + 1 < marks.length && marks[i + 1]!.from <= to) to = Math.max(to, marks[++i]!.to);
    if (from > pos) parts.push({ text: cell.text.slice(pos, from), marked: false });
    parts.push({ text: cell.text.slice(from, to), marked: true });
    pos = to;
  }
  if (pos < cell.text.length) parts.push({ text: cell.text.slice(pos), marked: false });
  return parts;
}
