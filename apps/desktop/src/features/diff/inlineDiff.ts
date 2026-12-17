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
    // matching content across line breaks. Keep the character matrix bounded.
    const ranges = charRanges(oldText, newText);
    project(deleted, ranges.left, left, unified);
    project(inserted, ranges.right, right, unified);
  }
  return { left, right };
}

export function computeSideInlineRanges(hunks: DiffHunk[]) { return computeRanges(hunks, false); }
export function computeUnifiedInlineRanges(hunks: DiffHunk[]) { return computeRanges(hunks, true).left; }

export function charRanges(
  oldText: string,
  newText: string,
): { left: CharRange[]; right: CharRange[] } {
  if (oldText === newText) return { left: [], right: [] };

  let prefix = 0;
  const minLen = Math.min(oldText.length, newText.length);
  while (prefix < minLen && oldText.codePointAt(prefix) === newText.codePointAt(prefix)) prefix += oldText.codePointAt(prefix)! > 0xffff ? 2 : 1;

  let oldSuffix = oldText.length;
  let newSuffix = newText.length;
  while (
    oldSuffix > prefix &&
    newSuffix > prefix &&
    oldText[oldSuffix - 1] === newText[newSuffix - 1]
  ) {
    oldSuffix -= 1;
    newSuffix -= 1;
  }

  // A common low surrogate does not make two different characters equal.
  if (oldSuffix < oldText.length && /[\uDC00-\uDFFF]/.test(oldText[oldSuffix]!)) {
    oldSuffix++;
    newSuffix++;
  }
  const leftMid = oldText.slice(prefix, oldSuffix);
  const rightMid = newText.slice(prefix, newSuffix);

  const l = Array.from(leftMid), r = Array.from(rightMid);
  if (l.length && r.length && l.length * r.length <= MAX_TOKEN_LCS_CELLS) {
    const chars = (points: string[]) => {
      let start = 0;
      return points.map(text => {
        const token = { text, start };
        start += text.length;
        return token;
      });
    };
    const marks = diffTokens(chars(l), chars(r));
    const shift = (ranges: CharRange[]) => ranges.map(({ from, to }) => ({ from: from + prefix, to: to + prefix }));
    return { left: shift(marks.left), right: shift(marks.right) };
  }

  // For large middles, use the cheaper word-level match.
  if (leftMid.length + rightMid.length > 24) {
    const token = tokenRanges(leftMid, rightMid);
    return {
      left: token.left.map((r) => ({ from: r.from + prefix, to: r.to + prefix })),
      right: token.right.map((r) => ({ from: r.from + prefix, to: r.to + prefix })),
    };
  }

  return {
    left: prefix < oldSuffix ? [{ from: prefix, to: oldSuffix }] : [],
    right: prefix < newSuffix ? [{ from: prefix, to: newSuffix }] : [],
  };
}

function tokenize(s: string): { text: string; start: number }[] {
  const out: { text: string; start: number }[] = [];
  const re = /(\s+|[A-Za-z0-9_]+|[^\sA-Za-z0-9_])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    out.push({ text: m[0]!, start: m.index });
  }
  return out;
}

/** Cap token LCS matrix size to avoid O(n²) cliffs on long/minified lines. */
const MAX_TOKEN_LCS_CELLS = 40_000;

function tokenRanges(
  oldText: string,
  newText: string,
): { left: CharRange[]; right: CharRange[] } {
  const ot = tokenize(oldText);
  const nt = tokenize(newText);
  const n = ot.length;
  const m = nt.length;
  if (n * m > MAX_TOKEN_LCS_CELLS) {
    // Fall back to a single mid-span mark instead of a huge DP matrix.
    return {
      left: oldText.length ? [{ from: 0, to: oldText.length }] : [],
      right: newText.length ? [{ from: 0, to: newText.length }] : [],
    };
  }
  return diffTokens(ot, nt);
}

function diffTokens(ot: ReturnType<typeof tokenize>, nt: ReturnType<typeof tokenize>) {
  const n = ot.length;
  const m = nt.length;
  // LCS lengths
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] =
        ot[i]!.text === nt[j]!.text
          ? (dp[i + 1]![j + 1]! + 1) as number
          : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const keepOld = new Array<boolean>(n).fill(false);
  const keepNew = new Array<boolean>(m).fill(false);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (ot[i]!.text === nt[j]!.text) {
      keepOld[i] = true;
      keepNew[j] = true;
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      i += 1;
    } else {
      j += 1;
    }
  }

  return {
    left: mergeTokenMarks(ot, keepOld),
    right: mergeTokenMarks(nt, keepNew),
  };
}

function mergeTokenMarks(
  tokens: { text: string; start: number }[],
  keep: boolean[],
): CharRange[] {
  const ranges: CharRange[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (keep[i]) continue;
    const t = tokens[i]!;
    const from = t.start;
    const to = t.start + t.text.length;
    const last = ranges[ranges.length - 1];
    if (last && last.to === from) last.to = to;
    else ranges.push({ from, to });
  }
  return ranges;
}
