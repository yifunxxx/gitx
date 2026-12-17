import { Chunk } from "@codemirror/merge";
import { Text } from "@codemirror/state";
import type { DiffFileResult, DiffHunk, StagingDiffResult } from "@/lib/backend/bindings";
import { normalizeEolForDisplay } from "./diffPaint";

function lines(doc: Text, start: number, end: number, prefix: string) {
  if (start === end) return [];
  const first = doc.lineAt(Math.min(doc.length, start)).number;
  const result: string[] = [];
  for (let n = first; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (line.from >= end || (line.from === doc.length && line.length === 0)) break;
    result.push(prefix + line.text);
  }
  return result;
}

function preview(pair: DiffFileResult, leftText: string | null, rightText: string | null): DiffFileResult {
  if (leftText === pair.leftText && rightText === pair.rightText) return pair;
  const a = Text.of(normalizeEolForDisplay(leftText ?? "").split("\n"));
  const b = Text.of(normalizeEolForDisplay(rightText ?? "").split("\n"));
  const hunks: DiffHunk[] = Chunk.build(a, b, { scanLimit: 1000, timeout: 35 }).flatMap((chunk, index) => {
    const old = lines(a, chunk.fromA, chunk.toA, "-");
    const next = lines(b, chunk.fromB, chunk.toB, "+");
    // A zero-length side records the number of preceding lines, not the next
    // one-based line. An empty document has zero preceding lines.
    const start = (doc: Text, from: number, count: number) => from > doc.length
      ? doc.lines : doc.lineAt(from).number - (count ? 0 : 1);
    const oldStart = start(a, chunk.fromA, old.length);
    const newStart = start(b, chunk.fromB, next.length);
    return old.length || next.length ? [{ index, header: "", oldStart, newStart, oldLines: old.length,
      newLines: next.length, lines: [...old, ...next] }] : [];
  });
  return { ...pair, leftText, rightText, hunks };
}

/** Preview only: draft coordinates are never sent to the on-disk block API. */
export function stagingDraft(base: StagingDiffResult, index: string | null, local: string | null): StagingDiffResult {
  return {
    headToIndex: preview(base.headToIndex, base.headToIndex.leftText, index),
    indexToLocal: preview(base.indexToLocal, index, local),
  };
}
