import type { DiffFileResult } from "@/lib/backend/bindings";

export type StagingEdit = { from: number; to: number; insert: string };

type Span = { start: number; end: number };

function blockSpans(pair: DiffFileResult, ordinal: number): [Span, Span] | undefined {
  let block = 0;
  for (const hunk of pair.hunks) {
    let left = hunk.oldLines ? hunk.oldStart - 1 : hunk.oldStart;
    let right = hunk.newLines ? hunk.newStart - 1 : hunk.newStart;
    let i = 0;
    while (i < hunk.lines.length) {
      if (hunk.lines[i]![0] === " ") { left++; right++; i++; continue; }
      const a = left, b = right;
      while (i < hunk.lines.length) {
        const prefix = hunk.lines[i]![0];
        if (prefix === " ") break;
        if (prefix === "-") left++;
        else if (prefix === "+") right++;
        else return;
        i++;
      }
      if (block++ === ordinal) return [{ start: a, end: left }, { start: b, end: right }];
    }
  }
}

function lineOffsets(text: string) {
  const raw = [0], normalized = [0];
  let removed = 0;
  for (const newline of text.matchAll(/\r\n|\r|\n/g)) {
    const end = newline.index + newline[0].length;
    removed += newline[0].length - 1;
    raw.push(end);
    normalized.push(end - removed);
  }
  if (raw.at(-1) !== text.length) {
    raw.push(text.length);
    normalized.push(text.length - removed);
  }
  return { raw, normalized };
}

/** Exact displayed line block, with CodeMirror positions and original inserted separators. */
export function stagingBlockEdit(pair: DiffFileResult, ordinal: number, source: "left" | "right"): StagingEdit | undefined {
  if (pair.leftText === null || pair.rightText === null) return;
  const spans = blockSpans(pair, ordinal);
  if (!spans) return;
  const forward = source === "left";
  const [fromSpan, toSpan] = forward ? spans : [spans[1], spans[0]];
  const [fromText, toText] = forward ? [pair.leftText, pair.rightText] : [pair.rightText, pair.leftText];
  const fromOffsets = lineOffsets(fromText), toOffsets = lineOffsets(toText);
  const rawFrom = fromOffsets.raw[fromSpan.start], rawTo = fromOffsets.raw[fromSpan.end];
  const targetStart = toOffsets.raw[toSpan.start], targetEnd = toOffsets.raw[toSpan.end];
  const from = toOffsets.normalized[toSpan.start], to = toOffsets.normalized[toSpan.end];
  if (rawFrom === undefined || rawTo === undefined || targetStart === undefined || targetEnd === undefined || from === undefined || to === undefined) return;
  let insert = fromText.slice(rawFrom, rawTo);
  if (insert) {
    const eol = fromText.match(/\r\n|\r|\n/)?.[0] ?? toText.match(/\r\n|\r|\n/)?.[0] ?? "\n";
    if (targetStart === toText.length && targetStart > 0 && !/[\r\n]$/.test(toText)) insert = eol + insert;
    if (targetEnd < toText.length && !/[\r\n]$/.test(insert)) insert += eol;
  }
  if (insert === toText.slice(targetStart, targetEnd)) return;
  return { from, to, insert };
}
