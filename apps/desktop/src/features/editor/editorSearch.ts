import {
  EditorSelection,
  EditorState,
  StateEffect,
  StateField,
  type Extension,
  type SelectionRange,
  type Text,
} from "@codemirror/state";
import {
  EditorView,
  ViewPlugin,
  keymap,
  runScopeHandlers,
  type Panel,
  type ViewUpdate,
} from "@codemirror/view";
import {
  search,
  openSearchPanel,
  closeSearchPanel,
  findNext,
  findPrevious,
  replaceNext,
  replaceAll,
  selectMatches,
  SearchQuery,
  setSearchQuery,
  getSearchQuery,
  searchPanelOpen,
} from "@codemirror/search";
import { findActionIdByEvent } from "@/actions/keymap";
import {
  commentPrefixForLanguage,
  detectLanguage,
  extractWordAt,
} from "./lightweightHighlight";

let active: EditorView | null = null;

const MAX_SEARCH_SEED_LEN = 200;
const MAX_SEARCH_MATCH_COUNT = 10_000;

export type SearchMatchStats = {
  valid: boolean;
  total: number;
  current: number;
  capped: boolean;
};

export function collectSearchMatchStats(state: EditorState): SearchMatchStats {
  const query = getSearchQuery(state);
  if (!query.search) return { valid: true, total: 0, current: 0, capped: false };
  if (!query.valid) return { valid: false, total: 0, current: 0, capped: false };
  const cursor = query.getCursor(state);
  const selection = state.selection.main;
  let total = 0;
  let current = 0;
  let capped = false;
  for (let item = cursor.next(); !item.done; item = cursor.next()) {
    total += 1;
    const { from, to } = item.value;
    const selected = selection.from === from && selection.to === to;
    const caretInside = selection.empty && selection.head >= from && selection.head < to;
    if (!current && (selected || caretInside)) current = total;
    if (total >= MAX_SEARCH_MATCH_COUNT) {
      capped = !cursor.next().done;
      break;
    }
  }
  return { valid: true, total, current, capped };
}

const SEARCH_CENTER_SLACK_RATIO = 0.1;

function rangeMidY(view: EditorView, range: SelectionRange): { top: number; bottom: number } | null {
  const start = view.coordsAtPos(range.from);
  if (!start) return null;
  const endPos = range.empty ? range.from : Math.max(range.from, range.to - 1);
  const end = endPos === range.from ? start : (view.coordsAtPos(endPos) ?? start);
  return { top: Math.min(start.top, end.top), bottom: Math.max(start.bottom, end.bottom) };
}

/** True when the match is already close to the vertical middle of the editor scroller. */
export function searchMatchNearVerticalCenter(view: EditorView, range: SelectionRange): boolean {
  const box = view.scrollDOM.getBoundingClientRect();
  if (box.height <= 0) return false;
  const coords = rangeMidY(view, range);
  if (!coords) return false;
  if (coords.bottom <= box.top || coords.top >= box.bottom) return false;
  const slack = Math.max(view.defaultLineHeight * 2, box.height * SEARCH_CENTER_SLACK_RATIO);
  return Math.abs((coords.top + coords.bottom) / 2 - (box.top + box.height / 2)) <= slack;
}

/** Scroll a search hit to the vertical middle unless it is already near that position. */
export function scrollSearchMatchIntoView(range: SelectionRange, view: EditorView) {
  if (searchMatchNearVerticalCenter(view, range)) return EditorView.scrollIntoView(range);
  return EditorView.scrollIntoView(range, { y: "center" });
}

function sanitizeSeed(raw: string): string {
  if (raw.length > MAX_SEARCH_SEED_LEN) return "";
  if (!raw || raw.includes("\n") || raw.includes("\r")) return "";
  if (!raw.trim()) return "";
  return raw;
}

function selectedEditorSeed(state: EditorState): string {
  const { from, to } = state.selection.main;
  // Automatic seeding already rejects more than 200 UTF-16 units. Check
  // positions before serializing a selection that may cover the entire file.
  return to > from && to - from <= MAX_SEARCH_SEED_LEN
    ? sanitizeSeed(state.sliceDoc(from, to))
    : "";
}

/**
 * Compute initial find query for an editor:
 * 1) Non-empty single-line selection always wins.
 * 2) Otherwise reuse existing query if present.
 * 3) Otherwise fall back to the identifier word under the caret.
 */
export function extractSearchSeed(state: EditorState, fallbackQuery = ""): string {
  const sel = state.selection.main;
  const selected = selectedEditorSeed(state);
  if (selected) return selected;
  if (fallbackQuery) return fallbackQuery;
  return extractWordAt(state.doc, sel.head)?.word ?? "";
}

/**
 * Extract active single-line selected text from either the focused/active CodeMirror
 * editor, a focused input/textarea, or the document DOM selection (for global search).
 */
export function extractActiveSelectionText(doc: Document = document): string {
  const activeEl = doc.activeElement as HTMLElement | null;
  if (activeEl && (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA")) {
    const input = activeEl as HTMLInputElement | HTMLTextAreaElement;
    const start = input.selectionStart ?? 0;
    const end = input.selectionEnd ?? 0;
    if (end > start) {
      return end - start <= MAX_SEARCH_SEED_LEN
        ? sanitizeSeed(input.value.slice(start, end))
        : "";
    }
  }
  const cmEl = activeEl?.closest?.(".cm-editor") as HTMLElement | null;
  if (cmEl) {
    const view = EditorView.findFromDOM(cmEl);
    if (view) return selectedEditorSeed(view.state);
  }
  const domSel = doc.getSelection();
  if (domSel && !domSel.isCollapsed) {
    // CodeMirror renders only a viewport of the file. After a toolbar takes
    // focus, its native selection may contain a short fragment of a huge
    // editor selection. The document state remains the authoritative source.
    const anchor = domSel.anchorNode;
    const content = (anchor?.nodeType === 1 ? anchor as Element : anchor?.parentElement)
      ?.closest<HTMLElement>(".cm-content");
    const view = content ? EditorView.findFromDOM(content) : null;
    if (view) return selectedEditorSeed(view.state);
    // Native selection text follows rendered line breaks, whitespace and visibility.
    // Keep that behavior for ordinary DOM content outside virtualized editors.
    return sanitizeSeed(domSel.toString());
  }
  if (active?.dom.isConnected) {
    return selectedEditorSeed(active.state);
  }
  return "";
}

function seedEditorSearchQuery(view: EditorView): string {
  const current = getSearchQuery(view.state);
  const seed = extractSearchSeed(view.state, current.search);
  if (seed && seed !== current.search) {
    view.dispatch({
      effects: setSearchQuery.of(
        new SearchQuery({
          search: seed,
          caseSensitive: current.caseSensitive,
          regexp: current.regexp,
          wholeWord: current.wholeWord,
          replace: current.replace,
        }),
      ),
    });
  }
  return seed;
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

  const length = main.to - main.from;
  let needle: string | undefined;
  function findInGap(from: number, to: number): number | null {
    if (to - from < length) return null;
    // Match the document's logical newlines, independent of its save format.
    needle ??= state.doc.sliceString(main.from, main.to);
    return findLiteralInRange(state.doc, needle, from, to);
  }

  const existing = state.selection.ranges;
  const last = existing[existing.length - 1]!;
  let found = findInGap(last.to, state.doc.length);
  if (found === null) {
    let from = 0;
    // Searching the gaps also excludes matches spanning a selected range or cursor.
    for (const range of existing) {
      found = findInGap(from, range.from);
      if (found !== null) break;
      from = range.to;
    }
  }
  if (found === null) return false;
  const nextRanges: SelectionRange[] = [...existing, EditorSelection.range(found, found + length)];
  view.dispatch({
    selection: EditorSelection.create(nextRanges, nextRanges.length - 1),
    scrollIntoView: true,
    userEvent: "select",
  });
  return true;
}

function findLiteralInRange(doc: Text, needle: string, from: number, to: number): number | null {
  const chunkSize = Math.max(8192, needle.length * 2);
  while (from + needle.length <= to) {
    const end = Math.min(to, from + chunkSize);
    const index = doc.sliceString(from, end).indexOf(needle);
    if (index >= 0) return from + index;
    if (end === to) break;
    // Keep enough overlap to find a literal crossing the chunk boundary.
    from = end - needle.length + 1;
  }
  return null;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Standard editor `Mod-/` command: toggle line comments for all selected lines.
 */
export function toggleLineComment(view: EditorView, filePath?: string | null): boolean {
  if (!view.state.facet(EditorView.editable)) return false;
  const lang = detectLanguage(filePath);
  const prefix = commentPrefixForLanguage(lang);
  const escaped = escapeRegExp(prefix);
  const commentRe = new RegExp(`^(\\s*)${escaped}\\s?`);

  const doc = view.state.doc;
  const lines = [];
  let lastLine = 0;
  // Selection ranges are sorted; shared lines need only one change.
  for (const { from, to } of view.state.selection.ranges) {
    const startLine = doc.lineAt(from).number;
    const end = doc.lineAt(to);
    const endLine = to > from && end.from === to ? Math.max(startLine, end.number - 1) : end.number;
    for (let ln = Math.max(startLine, lastLine + 1); ln <= endLine; ln++) {
      lines.push(doc.line(ln));
    }
    lastLine = Math.max(lastLine, endLine);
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

/** Whether the replace row is expanded (IDEA-style). */
const setReplaceExpanded = StateEffect.define<boolean>();
const replaceExpanded = StateField.define({
  create: () => false,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setReplaceExpanded)) value = effect.value;
    }
    return value;
  },
});

function phrase(view: EditorView, key: string) {
  return view.state.phrase(key);
}

function el(
  tag: string,
  attrs: Record<string, string | boolean | ((event: Event) => void) | null | undefined> = {},
  children: (Node | string)[] = [],
): HTMLElement {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (typeof value === "function") {
      node.addEventListener(key.replace(/^on/i, "").toLowerCase(), value as EventListener);
    } else if (value === true) node.setAttribute(key, "");
    else if (key === "checked" && node instanceof HTMLInputElement) node.checked = true;
    else node.setAttribute(key, value);
  }
  for (const child of children) node.append(child);
  return node;
}

function toggle(
  name: string,
  checked: boolean,
  label: string,
  short: string,
  onchange: () => void,
) {
  const input = el("input", {
    type: "checkbox",
    name,
    form: "",
    checked: checked || undefined,
    "aria-label": label,
    onchange,
  }) as HTMLInputElement;
  input.checked = checked;
  const wrap = el("label", { class: "cm-search-toggle", title: label, "aria-label": label }, [
    input,
    el("span", {}, [short]),
  ]);
  return { input, wrap };
}

function button(name: string, onclick: () => void, content: string, title?: string) {
  return el(
    "button",
    {
      type: "button",
      class: "cm-button",
      name,
      onclick,
      title: title || content,
      "aria-label": title || content,
    },
    [content],
  );
}

function icon(name: "next" | "prev" | "expand" | "close" | "search") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute(
    "d",
    {
      next: "M12 5v14m-6-6 6 6 6-6",
      prev: "M12 19V5m-6 6 6-6 6 6",
      expand: "m9 5 7 7-7 7",
      close: "m6 6 12 12M6 18 18 6",
      search: "M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
    }[name],
  );
  svg.append(path);
  return svg;
}

function navigationButton(name: "next" | "prev", view: EditorView) {
  const node = button(
    name,
    () => (name === "next" ? findNext : findPrevious)(view),
    "",
    phrase(view, name === "next" ? "Find Next" : "Find Previous"),
  );
  node.classList.add("cm-search-navigation");
  node.append(icon(name));
  return node;
}

class IdeaSearchPanel implements Panel {
  dom: HTMLElement;
  readonly view: EditorView;
  private query: SearchQuery;
  private readonly searchField: HTMLInputElement;
  private readonly replaceField: HTMLInputElement;
  private readonly caseField: HTMLInputElement;
  private readonly reField: HTMLInputElement;
  private readonly wordField: HTMLInputElement;
  private readonly replaceRow: HTMLElement | null;
  private readonly expandBtn: HTMLButtonElement | null;
  private readonly countLabel: HTMLElement;
  private expanded: boolean;

  constructor(view: EditorView) {
    this.view = view;
    this.query = getSearchQuery(view.state);
    this.expanded = view.state.field(replaceExpanded) && !view.state.readOnly;
    this.commit = this.commit.bind(this);

    this.searchField = el("input", {
      value: this.query.search,
      placeholder: phrase(view, "Find"),
      "aria-label": phrase(view, "Find"),
      class: "cm-textfield",
      name: "search",
      form: "",
      spellcheck: "false",
      autocomplete: "off",
      "main-field": "true",
      oninput: this.commit,
      onchange: this.commit,
    }) as HTMLInputElement;
    this.searchField.value = this.query.search;

    this.replaceField = el("input", {
      value: this.query.replace,
      placeholder: phrase(view, "Replace"),
      "aria-label": phrase(view, "Replace"),
      class: "cm-textfield",
      name: "replace",
      form: "",
      spellcheck: "false",
      autocomplete: "off",
      oninput: this.commit,
      onchange: this.commit,
    }) as HTMLInputElement;
    this.replaceField.value = this.query.replace;

    const caseToggle = toggle(
      "case",
      this.query.caseSensitive,
      phrase(view, "match case"),
      "Aa",
      this.commit,
    );
    const reToggle = toggle("re", this.query.regexp, phrase(view, "regexp"), ".*", this.commit);
    const wordToggle = toggle(
      "word",
      this.query.wholeWord,
      phrase(view, "by word"),
      "W",
      this.commit,
    );
    this.caseField = caseToggle.input;
    this.reField = reToggle.input;
    this.wordField = wordToggle.input;
    this.countLabel = el("span", {
      class: "cm-search-count",
      "aria-live": "polite",
    });

    this.expandBtn = view.state.readOnly
      ? null
      : (el(
          "button",
          {
            type: "button",
            class: "cm-search-expand",
            name: "expand",
            "aria-expanded": String(this.expanded),
            "aria-label": phrase(view, "Expand replace"),
            title: phrase(view, "Expand replace"),
            onclick: () => this.setExpanded(!this.expanded),
          },
          [icon("expand")],
        ) as HTMLButtonElement);

    // Both rows share the panel's grid tracks. Options live inside the field,
    // keeping navigation distinct from the two replacement actions.
    const findActions = el("div", { class: "cm-search-actions" }, [
      navigationButton("prev", view),
      navigationButton("next", view),
      button("select", () => selectMatches(view), phrase(view, "all"), phrase(view, "Select All")),
    ]);
    const findOptions = el("div", { class: "cm-search-options" }, [
      caseToggle.wrap,
      reToggle.wrap,
      wordToggle.wrap,
    ]);
    const findRow = el("div", { class: "cm-search-row" }, [
      this.expandBtn ||
        el("span", { class: "cm-search-symbol", "aria-hidden": "true" }, [icon("search")]),
      el("div", { class: "cm-search-field" }, [this.searchField, this.countLabel, findOptions]),
      findActions,
      el(
        "button",
        {
          type: "button",
          name: "close",
          class: "cm-search-close",
          "aria-label": phrase(view, "close"),
          title: phrase(view, "close"),
          onclick: () => closeSearchPanel(view),
        },
        [icon("close")],
      ),
    ]);

    this.replaceRow = view.state.readOnly
      ? null
      : el("div", { class: "cm-search-row cm-search-replace" }, [
          el("div", { class: "cm-search-field" }, [this.replaceField]),
          el("div", { class: "cm-search-actions" }, [
            button(
              "replace",
              () => replaceNext(view),
              phrase(view, "replace"),
              phrase(view, "Replace Next"),
            ),
            button(
              "replaceAll",
              () => replaceAll(view),
              phrase(view, "replace all"),
              phrase(view, "Replace All"),
            ),
          ]),
        ]);

    this.dom = el(
      "div",
      {
        class: "cm-search",
        onkeydown: (event) => this.keydown(event as KeyboardEvent),
      },
      this.replaceRow ? [findRow, this.replaceRow] : [findRow],
    );
    this.applyExpanded();
    this.refreshCount();
  }

  private refreshCount() {
    const query = getSearchQuery(this.view.state);
    if (!query.search) {
      this.countLabel.hidden = true;
      this.countLabel.textContent = "";
      return;
    }
    this.countLabel.hidden = false;
    const stats = collectSearchMatchStats(this.view.state);
    if (!stats.valid) {
      this.countLabel.textContent = phrase(this.view, "Invalid regex");
      return;
    }
    if (!stats.total) {
      this.countLabel.textContent = phrase(this.view, "No results");
      return;
    }
    const total = stats.capped ? `${stats.total}+` : String(stats.total);
    this.countLabel.textContent = `${stats.current} / ${total}`;
  }

  private setExpanded(on: boolean) {
    if (this.view.state.readOnly) return;
    this.expanded = on;
    this.applyExpanded();
    this.view.dispatch({ effects: setReplaceExpanded.of(on) });
    if (on) this.replaceField.focus();
    else this.searchField.focus();
  }

  private applyExpanded() {
    if (!this.replaceRow || !this.expandBtn) return;
    this.replaceRow.hidden = !this.expanded;
    this.expandBtn.setAttribute("aria-expanded", String(this.expanded));
    const label = phrase(this.view, this.expanded ? "Collapse replace" : "Expand replace");
    this.expandBtn.setAttribute("aria-label", label);
    this.expandBtn.title = label;
  }

  commit() {
    const query = new SearchQuery({
      search: this.searchField.value,
      caseSensitive: this.caseField.checked,
      regexp: this.reField.checked,
      wholeWord: this.wordField.checked,
      replace: this.replaceField.value,
    });
    if (!query.eq(this.query)) {
      this.query = query;
      this.view.dispatch({ effects: setSearchQuery.of(query) });
    }
    this.refreshCount();
  }

  keydown(event: KeyboardEvent) {
    // Candidate confirmation/cancellation belongs to the IME, not the search command.
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (runScopeHandlers(this.view, event, "search-panel")) {
      event.preventDefault();
    } else if (event.key === "Enter" && event.target === this.searchField) {
      event.preventDefault();
      (event.shiftKey ? findPrevious : findNext)(this.view);
    } else if (event.key === "Enter" && event.target === this.replaceField) {
      event.preventDefault();
      replaceNext(this.view);
    }
  }

  update(update: ViewUpdate) {
    for (const tr of update.transactions) {
      for (const effect of tr.effects) {
        if (effect.is(setSearchQuery) && !effect.value.eq(this.query)) this.setQuery(effect.value);
        if (
          effect.is(setReplaceExpanded) &&
          effect.value !== this.expanded &&
          !this.view.state.readOnly
        ) {
          this.expanded = effect.value;
          this.applyExpanded();
          if (this.expanded) {
            this.replaceField.focus();
            this.replaceField.select();
          }
        }
      }
    }
    if (
      update.docChanged ||
      update.selectionSet ||
      update.transactions.some((tr) => tr.effects.some((effect) => effect.is(setSearchQuery)))
    ) {
      this.refreshCount();
    }
  }

  setQuery(query: SearchQuery) {
    this.query = query;
    this.searchField.value = query.search;
    this.replaceField.value = query.replace;
    this.caseField.checked = query.caseSensitive;
    this.reField.checked = query.regexp;
    this.wordField.checked = query.wholeWord;
    this.refreshCount();
  }

  mount() {
    if (this.expanded && !this.view.state.readOnly) {
      this.replaceField.select();
      return;
    }
    this.searchField.select();
  }

  get pos() {
    return 80;
  }

  get top() {
    return true;
  }
}

const commands = {
  "Editor.Find": (view: EditorView) => {
    seedEditorSearchQuery(view);
    if (!searchPanelOpen(view.state)) {
      // Fresh Ctrl+F opens find-only; do not inherit a prior replace expansion.
      view.dispatch({ effects: setReplaceExpanded.of(false) });
      openSearchPanel(view);
    }
    // When already open, focus find and leave an expanded replace row as-is (IDEA).
    queueMicrotask(() => {
      const input = view.dom.querySelector<HTMLInputElement>('input[name="search"]');
      input?.focus();
      input?.select();
    });
    return true;
  },
  "Editor.Replace": (view: EditorView) => {
    if (view.state.readOnly) return false;
    const seed = seedEditorSearchQuery(view);
    view.dispatch({ effects: setReplaceExpanded.of(true) });
    if (!searchPanelOpen(view.state)) openSearchPanel(view);
    queueMicrotask(() => {
      const targetName = seed ? "replace" : "search";
      const input = view.dom.querySelector<HTMLInputElement>(`input[name="${targetName}"]`);
      input?.focus();
      input?.select();
    });
    return true;
  },
  "Editor.FindNext": findNext,
  "Editor.FindPrevious": findPrevious,
  "Editor.ReplaceNext": replaceNext,
  "Editor.ReplaceAll": replaceAll,
};
export type EditorSearchAction = keyof typeof commands;
export function runEditorSearch(id: EditorSearchAction, view = active) {
  if (!view || !view.dom.isConnected) return false;
  return commands[id](view);
}
export function canSearchEditor(replace = false) {
  return !!active?.dom.isConnected && (!replace || !active.state.readOnly);
}

// CodeMirror style modules outlive individual editors. Reuse one search theme.
const searchTheme = EditorView.theme({
  // Keep editor panels below application dialogs and size against the editor,
  // including split diff panes, rather than the application window.
  "&": { isolation: "isolate", containerType: "inline-size", containerName: "editor-search" },
  ".cm-panels": {
    backgroundColor: "var(--color-dbx-chrome, var(--color-popover))",
    color: "var(--color-foreground)",
    fontFamily: "var(--font-sans)",
    fontSize: "12px",
    zIndex: "1",
  },
  ".cm-panels-top": { borderBottom: "1px solid var(--color-border)" },
  // Match the specificity of CM's default search panel. Its margins and
  // absolutely positioned close button otherwise escape the custom grid.
  ".cm-panel.cm-search": {
    padding: "7px 8px",
    display: "grid",
    gridTemplateColumns: "24px minmax(0, 1fr) max-content 24px",
    alignItems: "center",
    gap: "6px",
    position: "relative",
  },
  ".cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label": {
    margin: "0",
    fontFamily: "inherit",
  },
  ".cm-search-row": { display: "contents" },
  ".cm-search-row[hidden]": { display: "none" },
  ".cm-search-field": {
    gridColumn: "2",
    gridRow: "1",
    display: "flex",
    alignItems: "center",
    minWidth: "0",
    height: "28px",
    boxSizing: "border-box",
    background: "var(--color-background)",
    border: "1px solid var(--color-input, var(--color-border))",
    borderRadius: "6px",
    overflow: "hidden",
  },
  ".cm-search-field:focus-within": {
    borderColor: "color-mix(in srgb, var(--color-ring) 65%, var(--color-border))",
    boxShadow: "0 0 0 2px color-mix(in srgb, var(--color-ring) 12%, transparent)",
  },
  ".cm-search input.cm-textfield": {
    flex: "1 1 0",
    width: "0",
    minWidth: "0",
    height: "26px",
    padding: "0 8px",
    boxSizing: "border-box",
    border: "none",
    borderRadius: "0",
    background: "transparent",
    color: "var(--color-foreground)",
    fontSize: "12px",
    lineHeight: "26px",
    outline: "none",
    boxShadow: "none",
  },
  ".cm-search input.cm-textfield::placeholder": {
    color: "var(--color-muted-foreground)",
    opacity: "0.8",
  },
  ".cm-search-actions": {
    gridColumn: "3",
    gridRow: "1",
    display: "grid",
    gridTemplateColumns: "28px 28px minmax(70px, 1fr)",
    gap: "4px",
    alignItems: "center",
    minWidth: "0",
  },
  ".cm-search button.cm-button": {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    boxSizing: "border-box",
    height: "28px",
    minWidth: "0",
    padding: "0 9px",
    border: "1px solid var(--color-border)",
    borderRadius: "6px",
    background: "var(--color-background)",
    color: "var(--color-foreground)",
    fontSize: "12px",
    lineHeight: "1",
    whiteSpace: "nowrap",
    cursor: "pointer",
    boxShadow: "none",
  },
  ".cm-search button.cm-search-navigation": {
    padding: "0",
    borderColor: "transparent",
    background: "transparent",
    color: "var(--color-muted-foreground)",
  },
  ".cm-search button:hover": {
    background: "var(--color-accent)",
    color: "var(--color-foreground)",
  },
  ".cm-search button:focus-visible, .cm-search-toggle:has(input:focus-visible)": {
    outline: "2px solid var(--color-ring)",
    outlineOffset: "1px",
  },
  ".cm-search-expand, .cm-search-symbol, .cm-panel.cm-search button[name=close]": {
    position: "static",
    gridColumn: "1",
    gridRow: "1",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "24px",
    height: "28px",
    padding: "0",
    border: "none",
    borderRadius: "5px",
    background: "transparent",
    color: "var(--color-muted-foreground)",
    cursor: "pointer",
    boxSizing: "border-box",
  },
  ".cm-panel.cm-search button[name=close]": { gridColumn: "4" },
  ".cm-search-expand[aria-expanded=true] svg": { transform: "rotate(90deg)" },
  ".cm-search-options": {
    display: "flex",
    alignItems: "center",
    flex: "0 0 auto",
    gap: "2px",
    padding: "0 3px",
  },
  ".cm-search-count": {
    flex: "0 0 auto",
    padding: "0 6px",
    color: "var(--color-muted-foreground)",
    fontSize: "11px",
    lineHeight: "26px",
    whiteSpace: "nowrap",
  },
  ".cm-search-count[hidden]": { display: "none" },
  ".cm-panel.cm-search .cm-search-toggle": {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "23px",
    height: "22px",
    border: "1px solid transparent",
    borderRadius: "4px",
    boxSizing: "border-box",
    fontSize: "11px",
    lineHeight: "1",
    fontWeight: "500",
    color: "var(--color-muted-foreground)",
    cursor: "pointer",
    userSelect: "none",
  },
  ".cm-search-toggle:hover": { background: "var(--color-accent)" },
  ".cm-search-toggle:has(input:checked)": {
    background: "var(--color-selection)",
    color: "var(--color-selection-foreground)",
    borderColor: "color-mix(in srgb, var(--color-ring) 35%, transparent)",
  },
  ".cm-search-toggle input": {
    position: "absolute",
    opacity: "0",
    inset: "0",
    width: "100%",
    height: "100%",
    cursor: "pointer",
  },
  '.cm-search-toggle:has(input[name="word"]) span': {
    textDecoration: "underline",
    textUnderlineOffset: "3px",
  },
  ".cm-search-replace .cm-search-field": { gridRow: "2" },
  ".cm-search-replace .cm-search-actions": {
    gridRow: "2",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  },
  "@container editor-search (max-width: 520px)": {
    ".cm-panel.cm-search": { gridTemplateColumns: "24px minmax(0, 1fr) 24px", gap: "6px" },
    ".cm-search-field": { gridColumn: "2", gridRow: "1" },
    ".cm-panel.cm-search button[name=close]": { gridColumn: "3" },
    ".cm-search-actions": { gridColumn: "2", gridRow: "2", justifySelf: "start" },
    ".cm-search-replace .cm-search-field": { gridRow: "3" },
    ".cm-search-replace .cm-search-actions": { gridColumn: "2", gridRow: "4" },
  },
  ".cm-searchMatch": { backgroundColor: "#eab30830", outline: "1px solid #eab30860" },
  ".cm-searchMatch-selected": { backgroundColor: "#eab30860" },
});
// Stable document extensions can survive a view being destroyed and recreated.
// They contain no component callbacks or DOM references.
export const editorSearchState = [
  replaceExpanded,
  search({
    top: true,
    literal: true,
    createPanel: (view) => new IdeaSearchPanel(view),
    scrollToMatch: scrollSearchMatchIntoView,
  }),
];

export function editorSearch(translate?: (key: string) => string): Extension {
  return [
    EditorView.contentAttributes.of({ tabindex: "0" }),
    editorSearchState,
    keymap.of([{ key: "Escape", run: closeSearchPanel, scope: "editor search-panel" }]),
    ViewPlugin.define((view) => {
      const focus = () => {
        active = view;
      };
      const key = (event: KeyboardEvent) => {
        const id = findActionIdByEvent(event);
        if (id && id in commands) {
          // Resolve on every keystroke, so saved keymap overrides take effect
          // immediately in both editor content and the search panel inputs.
          if (runEditorSearch(id as EditorSearchAction, view)) {
            event.preventDefault();
            event.stopPropagation();
          }
        }
      };
      view.dom.addEventListener("focusin", focus);
      view.dom.addEventListener("keydown", key, true);
      return {
        destroy() {
          view.dom.removeEventListener("focusin", focus);
          view.dom.removeEventListener("keydown", key, true);
          if (active === view) active = null;
        },
      };
    }),
    EditorState.phrases.of(
      translate
        ? {
            Find: translate("editor.find"),
            Replace: translate("editor.replace"),
            next: translate("editor.findNext"),
            previous: translate("editor.findPrevious"),
            all: translate("editor.selectMatches"),
            "Find Next": translate("editor.findNextAction"),
            "Find Previous": translate("editor.findPreviousAction"),
            "Select All": translate("editor.selectAll"),
            "match case": translate("contentSearch.caseSensitive"),
            "by word": translate("contentSearch.wholeWord"),
            regexp: translate("contentSearch.regex"),
            replace: translate("editor.replaceNext"),
            "replace all": translate("editor.replaceAll"),
            "Replace Next": translate("editor.replaceNextAction"),
            "Replace All": translate("editor.replaceAllAction"),
            close: translate("common.close"),
            "Expand replace": translate("editor.expandReplace"),
            "Collapse replace": translate("editor.collapseReplace"),
            "No results": translate("editor.searchNoResults"),
            "Invalid regex": translate("editor.searchInvalidRegex"),
          }
        : {
            next: "Next",
            previous: "Prev",
            all: "Find All",
            "Find Next": "Find Next",
            "Find Previous": "Find Previous",
            "Select All": "Find All Matches",
            replace: "Replace",
            "replace all": "Replace All",
            "Replace Next": "Replace Current Match",
            "Replace All": "Replace All in File",
            "Expand replace": "Show Replace",
            "Collapse replace": "Hide Replace",
            "No results": "No results",
            "Invalid regex": "Invalid regex",
          },
    ),
    searchTheme,
  ];
}
