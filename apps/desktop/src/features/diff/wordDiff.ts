import { diff } from "@codemirror/merge";

export type WordSpan = { from: number; to: number };
type Chunk = WordSpan & { text: string };

// Like IntelliJ ByWordRt, align identifiers and line breaks before delimiters.
// Continuous scripts don't have spaces at word boundaries. Keep their code
// points separate and retain UTF-16 offsets for the CodeMirror document.
const continuous =
  /[\p{Ideographic}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Javanese}]/u;
function words(text: string) {
  const result: Chunk[] = [];
  let start = -1;
  let offset = 0;
  for (const char of text) {
    const single = continuous.test(char);
    if (!single && /[\p{L}\p{M}\p{N}_]/u.test(char)) {
      if (start < 0) start = offset;
    } else {
      if (start >= 0) {
        result.push({ from: start, to: offset, text: text.slice(start, offset) });
        start = -1;
      }
      if (single || char === "\n")
        result.push({ from: offset, to: offset + char.length, text: char });
    }
    offset += char.length;
  }
  if (start >= 0) result.push({ from: start, to: offset, text: text.slice(start) });
  return result;
}

function append(out: WordSpan[], from: number, to: number) {
  if (from >= to) return;
  const last = out.at(-1);
  if (last && last.to >= from) last.to = Math.max(last.to, to);
  else out.push({ from, to });
}

function mark(out: WordSpan[], text: string, offset: number, start: number, end: number) {
  if (/\S/.test(text.slice(start, end))) {
    while (start < end && /\s/.test(text[start]!)) start++;
    while (end > start && /\s/.test(text[end - 1]!)) end--;
  }
  append(out, offset + start, offset + end);
}

export function compareWords(before: string, after: string) {
  const left: WordSpan[] = [],
    right: WordSpan[] = [];
  if (before !== after && Math.max(before.length, after.length) <= inlineLimit)
    compare(before, after, words(before), left, right);
  return { left, right };
}

// Use one BMP unit per word, so the bounded sequence diff never splits
// identifiers. The shared dictionary covers both inputs without surrogates.
export const inlineLimit = 40000;
function compare(text: string, other: string, a: Chunk[], out: WordSpan[], opposite?: WordSpan[]) {
  const b = words(other);
  const ids = new Map<string, number>();
  function encode(chunk: Chunk) {
    let id = ids.get(chunk.text);
    if (id === undefined) {
      id = ids.size;
      ids.set(chunk.text, id);
    }
    return String.fromCharCode(id);
  }
  const left = a.map(encode).join("");
  const right = b.map(encode).join("");
  if (ids.size > 0xd800) return;
  let from = 0,
    otherFrom = 0;
  function gap(to: number, otherTo: number) {
    if (from >= to && (!opposite || otherFrom >= otherTo)) return;
    const x = text.slice(from, to);
    const y = other.slice(otherFrom, otherTo);
    if (x === y) return;
    // Only re-align separators here. Different identifiers sharing a prefix
    // stay whole, even in a list of several replacements.
    const masked = (s: string, mask: string) =>
      s.replace(/[\p{L}\p{M}\p{N}_]+/gu, (m) => mask.repeat(m.length));
    for (const part of diff(masked(x, "\x01"), masked(y, "\x02"), { scanLimit: 300 })) {
      mark(out, x, from, part.fromA, part.toA);
      if (opposite) mark(opposite, y, otherFrom, part.fromB, part.toB);
    }
  }
  let i = 0,
    j = 0;
  function equalUntil(end: number) {
    while (i < end) {
      const l = a[i++]!,
        r = b[j++]!;
      gap(l.from, r.from);
      from = l.to;
      otherFrom = r.to;
    }
  }
  for (const change of diff(left, right, { scanLimit: 300 })) {
    equalUntil(change.fromA);
    i = change.toA;
    j = change.toB;
  }
  equalUntil(a.length);
  gap(text.length, other.length);
}

export function inlineChanges(text: string, others: string[]) {
  if (!text || text.length > inlineLimit) return [];
  const changes: WordSpan[] = [];
  let tokens: Chunk[] | undefined;
  for (const other of others) {
    if (text === other || other.length > inlineLimit) continue;
    const spans: WordSpan[] = [];
    compare(text, other, (tokens ??= words(text)), spans);
    changes.push(...spans);
  }
  if (others.length < 2) return changes;
  const combined: WordSpan[] = [];
  for (const span of changes.sort((a, b) => a.from - b.from)) append(combined, span.from, span.to);
  return combined;
}
