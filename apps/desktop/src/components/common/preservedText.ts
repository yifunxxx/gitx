import {
  ChangeSet,
  EditorState,
  Facet,
  RangeSet,
  RangeSetBuilder,
  RangeValue,
  StateEffect,
  StateField,
  Text,
  type Range,
} from "@codemirror/state";
import { invertedEffects } from "@codemirror/commands";

// CodeMirror uses one document position per line break. Keep the source's
// actual separators separately so even mixed LF/CRLF files survive edits/undo.
class LineEnding extends RangeValue {
  override startSide = 1;
  override endSide = -1;
  constructor(readonly text: string) {
    super();
  }
}
const endings = new Map(["\n", "\r\n", "\r"].map((text) => [text, new LineEnding(text)]));
const preferredEnding = Facet.define<string, string>({ combine: (values) => values[0] ?? "\n" });
export const restoreEndings = StateEffect.define<RangeSet<LineEnding>>({
  map: (value, changes) => value.map(changes),
});

const lineEndings = StateField.define<RangeSet<LineEnding>>({
  create: () => RangeSet.empty,
  update(value, transaction) {
    if (transaction.docChanged) {
      value = value.map(transaction.changes);
      const added: Range<LineEnding>[] = [];
      const ending = endings.get(transaction.state.facet(preferredEnding))!;
      transaction.changes.iterChanges((_from, _to, start, _end, inserted) => {
        let offset = start;
        for (let line = 1; line < inserted.lines; line++) {
          offset += inserted.line(line).length;
          added.push(ending.range(offset, offset + 1));
          offset++;
        }
      });
      value = value.update({ add: added, sort: true });
    }
    for (const effect of transaction.effects) {
      if (!effect.is(restoreEndings)) continue;
      const replacements: Range<LineEnding>[] = [];
      const positions = new Set<number>();
      for (const cursor = effect.value.iter(); cursor.value; cursor.next()) {
        positions.add(cursor.from);
        replacements.push(cursor.value.range(cursor.from, cursor.to));
      }
      if (replacements.length) {
        value = value.update({
          filterFrom: replacements[0]!.from,
          filterTo: replacements.at(-1)!.to,
          filter: (from) => !positions.has(from),
          add: replacements,
        });
      }
    }
    return value;
  },
});

// Uniform files can serialize directly from CodeMirror's text tree without
// allocating a fragment for every newline. Explicit mixed inserts disable it.
const uniformEnding = StateField.define<string | null>({
  create: () => null,
  update(value, transaction) {
    if (value === null) return null;
    transaction.changes.iterChanges((_from, _to, _start, _end, inserted) => {
      if (inserted.lines > 1 && transaction.state.facet(preferredEnding) !== value) value = null;
    });
    for (const effect of transaction.effects) {
      if (!effect.is(restoreEndings)) continue;
      for (const cursor = effect.value.iter(); cursor.value; cursor.next()) {
        if (cursor.value.text !== value) return null;
      }
    }
    return value;
  },
});

export function parseSource(text: string) {
  const marks = new RangeSetBuilder<LineEnding>();
  const lines: string[] = [];
  const separator = /\r\n|\r|\n/g;
  let offset = 0;
  let removed = 0;
  let preferred = "";
  let uniform = true;
  // Build the text tree during the same scan as the original separators.
  // A normalized string would have to be allocated, then split again by CM.
  for (let match; (match = separator.exec(text));) {
    lines.push(text.slice(offset, match.index));
    const from = match.index - removed;
    marks.add(from, from + 1, endings.get(match[0])!);
    offset = separator.lastIndex;
    removed += match[0].length - 1;
    preferred ||= match[0];
    if (match[0] !== preferred) uniform = false;
  }
  lines.push(text.slice(offset));
  return {
    doc: Text.of(lines),
    endings: marks.finish(),
    preferred: preferred || "\n",
    uniform,
  };
}

export function sourceExtensions(source: ReturnType<typeof parseSource>) {
  return [
    preferredEnding.of(source.preferred),
    lineEndings.init(() => source.endings),
    uniformEnding.init(() => (source.uniform ? source.preferred : null)),
    invertedEffects.of((transaction) => {
      const removed: Range<LineEnding>[] = [];
      const old = transaction.startState.field(lineEndings);
      transaction.changes.iterChangedRanges((from, to) => {
        if (from === to) return;
        old.between(from, to, (start, end, value) => {
          if (start >= from && start < to) removed.push(value.range(start, end));
        });
      });
      return removed.length ? [restoreEndings.of(RangeSet.of(removed, true))] : [];
    }),
  ];
}

// Retain only immutable text/line endings, never view callbacks or undo history.
export class SourceSnapshot {
  private serialized: string | undefined;

  constructor(
    readonly doc: Text,
    private readonly breaks: RangeSet<LineEnding>,
    private readonly separator: string | null,
  ) {}

  get text(): string {
    return this.serialized ??= serializeSource(this.doc, this.breaks, this.separator);
  }

  eq(other: SourceSnapshot): boolean {
    if (this === other) return true;
    if (!this.doc.eq(other.doc)) return false;
    if (this.doc.lines === 1 || this.breaks === other.breaks) return true;
    if (this.separator !== null && other.separator !== null)
      return this.separator === other.separator;
    let equal = true;
    // RangeSet.eq only visits point ranges in the bundled CodeMirror version.
    // These line endings are ordinary spans, so compare all changed spans.
    RangeSet.compare([this.breaks], [other.breaks], ChangeSet.empty(this.doc.length), {
      compareRange: () => { equal = false; },
      comparePoint: () => { equal = false; },
    });
    return equal;
  }
}

export function sourceSnapshot(state: EditorState) {
  return new SourceSnapshot(state.doc, state.field(lineEndings), state.field(uniformEnding));
}

export function sourceText(state: EditorState) {
  return serializeSource(state.doc, state.field(lineEndings), state.field(uniformEnding));
}

function serializeSource(doc: Text, breaks: RangeSet<LineEnding>, separator: string | null): string {
  if (separator !== null) return doc.sliceString(0, doc.length, separator);
  const pieces: string[] = [];
  let offset = 0;
  let ending: string | undefined;
  for (const cursor = breaks.iter(); cursor.value; cursor.next()) {
    if (ending !== undefined && cursor.value.text !== ending) {
      pieces.push(doc.sliceString(offset, cursor.from, ending));
      offset = cursor.from;
    }
    ending = cursor.value.text;
  }
  pieces.push(doc.sliceString(offset, doc.length, ending));
  return pieces.join("");
}
