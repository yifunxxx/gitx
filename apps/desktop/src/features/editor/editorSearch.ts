import {
  EditorSelection,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type SelectionRange,
} from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import {
  commentPrefixForLanguage,
  detectLanguage,
  extractWordAt,
} from "./lightweightHighlight";

export type SearchOptions = {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
};

export type SearchMatch = {
  from: number;
  to: number;
};

export type SearchResult = {
  matches: SearchMatch[];
  truncated: boolean;
  error: string | null;
};

const MAX_SEARCH_SEED_LEN = 200;
const MAX_MATCHES = 5000;
const WORD_CHAR_RE = /[\w$\u4e00-\u9fa5]/;

function sanitizeSeed(raw: string): string {
  if (!raw || raw.includes("\n") || raw.includes("\r")) return "";
  if (!raw.trim() || raw.length > MAX_SEARCH_SEED_LEN) return "";
  return raw;
}

/**
 * Compute initial find query for an editor:
 * 1) Non-empty single-line selection always wins (standard IDE / editor behavior).
 * 2) Otherwise reuse previous query if present.
 * 3) Otherwise fall back to the identifier word under the caret.
 */
export function extractSearchSeed(state: EditorState, fallbackQuery = ""): string {
  const sel = state.selection.main;
  if (!sel.empty) {
    const selected = sanitizeSeed(state.sliceDoc(sel.from, sel.to));
    if (selected) return selected;
  }
  if (fallbackQuery) return fallbackQuery;
  return extractWordAt(state.doc, sel.head)?.word ?? "";
}

/**
 * Extract active single-line selected text from either the focused CodeMirror view
 * or the document DOM selection (for global search palettes & toolbars).
 */
export function extractActiveSelectionText(doc: Document = document): string {
  const active = doc.activeElement as HTMLElement | null;
  const cmEl = active?.closest?.(".cm-editor") as HTMLElement | null;
  if (cmEl) {
    const view = EditorView.findFromDOM(cmEl);
    if (view) {
      const sel = view.state.selection.main;
      if (!sel.empty) {
        const selected = sanitizeSeed(view.state.sliceDoc(sel.from, sel.to));
        if (selected) return selected;
      }
    }
  }
  if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) {
    const input = active as HTMLInputElement | HTMLTextAreaElement;
    const start = input.selectionStart ?? 0;
    const end = input.selectionEnd ?? 0;
    if (end > start) {
      const selected = sanitizeSeed(input.value.slice(start, end));
      if (selected) return selected;
    }
  }
  const domSel = doc.getSelection();
  if (domSel && !domSel.isCollapsed) {
    const selected = sanitizeSeed(domSel.toString());
    if (selected) return selected;
  }
  return "";
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWordBoundary(text: string, from: number, to: number): boolean {
  const before = from > 0 ? text[from - 1]! : "";
  const after = to < text.length ? text[to]! : "";
  const first = text[from] ?? "";
  const last = text[to - 1] ?? "";
  const leftOk = !WORD_CHAR_RE.test(first) || !before || !WORD_CHAR_RE.test(before);
  const rightOk = !WORD_CHAR_RE.test(last) || !after || !WORD_CHAR_RE.test(after);
  return leftOk && rightOk;
}

export function findAllMatches(
  docText: string,
  query: string,
  opts: SearchOptions,
): SearchResult {
  if (!query) return { matches: [], truncated: false, error: null };

  const matches: SearchMatch[] = [];
  if (opts.regex) {
    let re: RegExp;
    try {
      re = new RegExp(query, opts.caseSensitive ? "g" : "gi");
    } catch (err) {
      return {
        matches: [],
        truncated: false,
        error: err instanceof Error ? err.message : "Invalid regex",
      };
    }
    let m: RegExpExecArray | null;
    while ((m = re.exec(docText)) !== null) {
      const len = m[0].length;
      if (len === 0) {
        re.lastIndex += 1;
        if (re.lastIndex > docText.length) break;
        continue;
      }
      const from = m.index;
      const to = from + len;
      if (!opts.wholeWord || hasWordBoundary(docText, from, to)) {
        matches.push({ from, to });
        if (matches.length >= MAX_MATCHES) {
          return { matches, truncated: true, error: null };
        }
      }
    }
    return { matches, truncated: false, error: null };
  }

  const haystack = opts.caseSensitive ? docText : docText.toLowerCase();
  const needle = opts.caseSensitive ? query : query.toLowerCase();
  let idx = haystack.indexOf(needle);
  while (idx >= 0) {
    const to = idx + needle.length;
    if (!opts.wholeWord || hasWordBoundary(docText, idx, to)) {
      matches.push({ from: idx, to });
      if (matches.length >= MAX_MATCHES) {
        return { matches, truncated: true, error: null };
      }
    }
    idx = haystack.indexOf(needle, idx + Math.max(1, needle.length));
  }
  return { matches, truncated: false, error: null };
}

export function pickInitialMatchIndex(matches: SearchMatch[], cursorFrom: number): number {
  if (!matches.length) return -1;
  const idx = matches.findIndex((m) => m.from >= cursorFrom);
  return idx >= 0 ? idx : 0;
}

export const setSearchHighlights = StateEffect.define<{
  matches: SearchMatch[];
  activeIndex: number;
}>();

const SEARCH_MATCH_DECO = Decoration.mark({ class: "cm-search-match" });
const SEARCH_ACTIVE_DECO = Decoration.mark({ class: "cm-search-match-current" });

const searchHighlightField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(deco, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setSearchHighlights)) {
        const { matches, activeIndex } = effect.value;
        if (!matches.length) return Decoration.none;
        const builder = new RangeSetBuilder<Decoration>();
        const docLen = tr.state.doc.length;
        for (let i = 0; i < matches.length; i++) {
          const m = matches[i]!;
          if (m.from >= 0 && m.to > m.from && m.to <= docLen) {
            builder.add(
              m.from,
              m.to,
              i === activeIndex ? SEARCH_ACTIVE_DECO : SEARCH_MATCH_DECO,
            );
          }
        }
        return builder.finish();
      }
    }
    return tr.docChanged ? deco.map(tr.changes) : deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const searchHighlightTheme = EditorView.theme({
  ".cm-search-match": {
    backgroundColor: "rgb(var(--cm-search-match))",
    borderRadius: "2px",
  },
  ".cm-search-match-current": {
    backgroundColor: "rgb(var(--cm-search-match-current))",
    borderRadius: "2px",
    outline: "1px solid rgb(var(--warning))",
  },
});

export function editorSearchHighlight(): Extension[] {
  return [searchHighlightField, searchHighlightTheme];
}

/**
 * Standard editor `Mod-d` command:
 * - If selection is empty, select the word under the caret.
 * - Otherwise add the next occurrence of the selected text as an additional selection range.
 */
export function selectWordOrNextOccurrence(view: EditorView): boolean {
  const state = view.state;
  const main = state.selection.main;
  if (main.empty) {
    const word = extractWordAt(state.doc, main.head);
    if (!word) return false;
    view.dispatch({
      selection: EditorSelection.range(word.from, word.to),
      scrollIntoView: true,
      userEvent: "select",
    });
    return true;
  }

  const needle = state.sliceDoc(main.from, main.to);
  if (!needle) return false;
  const text = state.doc.toString();
  const existing = state.selection.ranges;
  const last = existing[existing.length - 1]!;
  let idx = text.indexOf(needle, last.to);
  if (idx < 0) idx = text.indexOf(needle, 0);
  while (idx >= 0) {
    const to = idx + needle.length;
    const overlap = existing.some((r) => !(to <= r.from || idx >= r.to));
    if (!overlap) {
      const nextRanges: SelectionRange[] = [...existing, EditorSelection.range(idx, to)];
      view.dispatch({
        selection: EditorSelection.create(nextRanges, nextRanges.length - 1),
        scrollIntoView: true,
        userEvent: "select",
      });
      return true;
    }
    idx = text.indexOf(needle, idx + 1);
    if (idx >= last.from) break;
  }
  return false;
}

/**
 * Standard editor `Mod-/` command: toggle line comments for the selected line range.
 */
export function toggleLineComment(view: EditorView, filePath?: string | null): boolean {
  if (!view.state.facet(EditorView.editable)) return false;
  const lang = detectLanguage(filePath);
  const prefix = commentPrefixForLanguage(lang);
  const escaped = escapeRegExp(prefix);
  const commentRe = new RegExp(`^(\\s*)${escaped}\\s?`);

  const doc = view.state.doc;
  const { from, to } = view.state.selection.main;
  const startLine = doc.lineAt(from).number;
  const endLine =
    to > from && doc.lineAt(to).from === to
      ? Math.max(startLine, doc.lineAt(to).number - 1)
      : doc.lineAt(to).number;

  const lines = [];
  for (let ln = startLine; ln <= endLine; ln++) {
    lines.push(doc.line(ln));
  }
  const nonEmpty = lines.filter((l) => l.text.trim().length > 0);
  if (!nonEmpty.length) return false;

  const allCommented = nonEmpty.every((l) => commentRe.test(l.text));
  const changes = lines
    .filter((l) => l.text.trim().length > 0)
    .map((l) => {
      if (allCommented) {
        const m = commentRe.exec(l.text)!;
        const removeFrom = l.from + m[1]!.length;
        const removeTo = l.from + m[0].length;
        return { from: removeFrom, to: removeTo, insert: "" };
      }
      const indentLen = l.text.length - l.text.trimStart().length;
      return { from: l.from + indentLen, to: l.from + indentLen, insert: `${prefix} ` };
    });

  view.dispatch({ changes, userEvent: "input.comment" });
  return true;
}
