import {
  Compartment,
  EditorState,
  StateEffect,
  StateField,
  type Extension,
  type Text,
} from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import {
  LanguageDescription,
  StreamLanguage,
  codeFolding,
  foldCode,
  foldEffect,
  foldGutter,
  foldService,
  foldState,
  foldable,
  forceParsing,
  language,
  syntaxTree,
  syntaxTreeAvailable,
  unfoldAll,
  unfoldCode,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { cancellableWait } from "@/lib/cancellableWait";
import { foldingLanguage } from "./foldingLanguage";

type FoldRange = { from: number; to: number };
const languageConfig = new Compartment();
const setFoldingBusy = StateEffect.define<boolean>();
const foldingBusy = StateField.define({
  create: () => false,
  update(value, transaction) {
    if (transaction.docChanged || transaction.selection) value = false;
    for (const effect of transaction.effects) if (effect.is(setFoldingBusy)) value = effect.value;
    return value;
  },
  provide: (field) =>
    EditorView.editorAttributes.from(field, (busy) => ({ "aria-busy": String(busy) })),
});

/** Only the user's folded ranges belong to a hidden tab's document. */
export const editorFoldingState: Extension = foldState;

const indentCache = new WeakMap<Text, { tabSize: number; ranges: Map<number, FoldRange | null> }>();
const lezerFallbackCache = new WeakMap<
  Text,
  { treeLen: number; tabSize: number; ranges: Map<number, FoldRange | null> }
>();
/** Generous enough for large unknown files; still bounded so a gutter probe cannot hang. */
const MAX_INDENT_LINES = 20_000;
const MAX_INDENT_CHARS = 500_000;
const PARSE_SLICE_MS = 12;
// Let a restored tab paint and a rapid second switch cancel offscreen work.
const RESTORED_PARSE_DELAY_MS = 64;

function indentation(text: string, tabSize: number) {
  let width = 0;
  for (const char of text) {
    if (char === " ") width++;
    else if (char === "\t") width += tabSize - (width % tabSize);
    else break;
  }
  return width;
}

// Unknown files and legacy stream modes fold by indentation. Parsed Lezer
// languages prefer fold nodes (so braces in strings/comments cannot create
// folds), but while their incremental tree still lags behind a long document
// the gutter would otherwise go blank — use indentation until the tree covers
// the candidate line, then step aside. Fallback hits must not populate the
// indent cache, or a later complete tree would keep returning stale ranges.
function indentationFold(state: EditorState, from: number, to: number): FoldRange | null {
  const parser = state.facet(language);
  const lezer = !!(parser && !(parser instanceof StreamLanguage));
  const treeLen = lezer ? syntaxTree(state).length : 0;
  if (lezer && treeLen >= to) return null;
  let cache: Map<number, FoldRange | null>;
  if (lezer) {
    let entry = lezerFallbackCache.get(state.doc);
    if (!entry || entry.tabSize !== state.tabSize || entry.treeLen !== treeLen) {
      entry = { treeLen, tabSize: state.tabSize, ranges: new Map() };
      lezerFallbackCache.set(state.doc, entry);
    }
    cache = entry.ranges;
  } else {
    let entry = indentCache.get(state.doc);
    if (!entry || entry.tabSize !== state.tabSize) {
      entry = { tabSize: state.tabSize, ranges: new Map() };
      indentCache.set(state.doc, entry);
    }
    cache = entry.ranges;
  }
  if (cache.has(from)) return cache.get(from)!;
  const remember = (pos: number, range: FoldRange | null) => {
    cache.set(pos, range);
    return range;
  };
  const first = state.doc.lineAt(from);
  // Apply the same budget to the candidate itself before scanning its text.
  // The gutter also asks about blank lines repeatedly within one document.
  if (first.to - from > MAX_INDENT_CHARS || !first.text.trim()) return remember(from, null);
  const stack = [{ from, to, indent: indentation(first.text, state.tabSize) }];
  let lastEnd = to;
  const finish = (end: number, indent: number) => {
    while (stack.length && stack.at(-1)!.indent >= indent) {
      const item = stack.pop()!;
      remember(item.from, end > item.to ? { from: item.to, to: end } : null);
    }
  };
  for (let number = first.number + 1; number <= state.doc.lines; number++) {
    const line = state.doc.line(number);
    if (number - first.number > MAX_INDENT_LINES || line.to - from > MAX_INDENT_CHARS) {
      // Never hide a truncated block. Nested completed blocks remain usable.
      for (const item of stack) remember(item.from, null);
      return cache.get(from) ?? null;
    }
    if (!line.text.trim()) continue;
    const indent = indentation(line.text, state.tabSize);
    finish(lastEnd, indent);
    if (!stack.length) return cache.get(from) ?? null;
    stack.push({ from: line.from, to: line.to, indent });
    lastEnd = line.to;
  }
  finish(lastEnd, -1);
  return cache.get(from) ?? null;
}

function descriptionFor(path: string, state: EditorState) {
  const filename = path.replace(/\\/g, "/").split("/").at(-1) ?? path;
  const known = LanguageDescription.matchFilename(languages, filename);
  if (known) return known;
  const prefix = state.doc.sliceString(0, Math.min(4096, state.doc.length));
  return /^\s*[[{]/u.test(prefix) ? LanguageDescription.matchLanguageName(languages, "JSON") : null;
}

function loadedLanguage(description: LanguageDescription | null | undefined) {
  if (!description) return null;
  return description.support && foldingLanguage(description.support.language);
}

type Options = {
  path: () => string;
  translate?: (key: string) => string;
  onError?: (error: unknown) => void;
};
const controllers = new WeakMap<EditorView, FoldingController>();

const FOLD_MARKER_SVG =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">' +
  '<path fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" ' +
  'stroke-linejoin="round" d="M5.5 6.25 8 8.75l2.5-2.5"/></svg>';

function foldMarker(open: boolean, title: string) {
  const marker = document.createElement("span");
  marker.className = open
    ? "cm-foldMarker cm-foldMarker-open"
    : "cm-foldMarker cm-foldMarker-closed";
  marker.title = title;
  marker.setAttribute("aria-label", title);
  marker.innerHTML = FOLD_MARKER_SVG;
  return marker;
}

function foldedPlaceholder(state: EditorState, range: FoldRange) {
  const lines = state.doc.lineAt(range.to).number - state.doc.lineAt(range.from).number;
  return lines > 1 ? `… ${lines}` : "…";
}

class FoldingController {
  private alive = true;
  private requested: LanguageDescription | null | undefined;
  private loading: Promise<void> = Promise.resolve();
  private cancelLoading: (() => void) | undefined;
  private generation = 0;
  private command = 0;
  private parseGeneration = 0;
  private scheduled = false;
  private parseTask: Promise<boolean> | undefined;
  private frame: ReturnType<typeof setTimeout> | undefined;
  private resumeFrame: (() => void) | undefined;

  constructor(
    readonly view: EditorView,
    readonly options: Options,
  ) {
    controllers.set(view, this);
    this.scheduleLanguage();
  }

  update(update: ViewUpdate) {
    if (update.docChanged || update.selectionSet) this.command++;
    this.scheduleLanguage();
    if (update.docChanged) {
      this.cancelParsing();
      this.scheduleFullParse();
    } else if (
      update.viewportChanged &&
      this.view.state.facet(language) &&
      !syntaxTreeAvailable(this.view.state, this.view.viewport.to)
    ) {
      // forceParsing can dispatch. Never run it inside CodeMirror's update cycle.
      this.scheduleFullParse();
    }
  }

  private scheduleLanguage() {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (this.alive) this.ensureLanguage();
    });
  }

  private scheduleFullParse(delay = 0): Promise<boolean> {
    if (this.parseTask) return this.parseTask;
    const state = this.view.state;
    const parser = state.facet(language);
    if (!parser || parser instanceof StreamLanguage || syntaxTreeAvailable(state, state.doc.length))
      return Promise.resolve(true);
    return (this.parseTask = this.parseDocument(this.parseGeneration, delay));
  }

  private async parseDocument(generation: number, delay: number) {
    try {
      // Yield before the first slice as well. Scroll, Fold and readiness checks
      // share one task, which always prioritizes the latest viewport.
      while (this.alive && generation === this.parseGeneration) {
        await this.pause(delay);
        delay = 0;
        if (!this.alive || generation !== this.parseGeneration) return false;
        const { state, viewport } = this.view;
        const end = state.doc.length;
        const target = syntaxTreeAvailable(state, viewport.to) ? end : viewport.to;
        if (forceParsing(this.view, target, PARSE_SLICE_MS) && target === end)
          return this.alive && generation === this.parseGeneration;
      }
      return false;
    } catch (error) {
      if (this.options.onError) this.options.onError(error);
      else console.error("Code parsing failed", error);
      return false;
    } finally {
      if (generation === this.parseGeneration) this.parseTask = undefined;
    }
  }

  private ensureLanguage() {
    const wanted = descriptionFor(this.options.path(), this.view.state);
    if (wanted === this.requested) return this.loading;
    this.cancel();
    this.cancelLoading?.();
    this.cancelLoading = undefined;
    this.requested = wanted;
    const generation = ++this.generation;
    const installed = this.view.state.facet(language);
    if (installed === loadedLanguage(wanted)) {
      this.scheduleFullParse(RESTORED_PARSE_DELAY_MS);
      return (this.loading = Promise.resolve());
    }
    // Clear obsolete language immediately on rename. Fold positions themselves
    // remain document state; switching language must not change text or history.
    if (installed) this.view.dispatch({ effects: languageConfig.reconfigure([]) });
    if (!wanted) return (this.loading = Promise.resolve());
    const wait = cancellableWait(wanted.load());
    this.cancelLoading = wait.cancel;
    this.loading = wait.result.then(
      (result) => {
        if (result.cancelled) return;
        if (!this.alive || generation !== this.generation) return;
        this.cancelLoading = undefined;
        // A rename can occur without an intervening editor transaction.
        if (wanted !== descriptionFor(this.options.path(), this.view.state)) {
          this.ensureLanguage();
          return;
        }
        this.view.dispatch({
          effects: languageConfig.reconfigure(foldingLanguage(result.value.language)),
        });
        this.scheduleFullParse();
      },
      () => {
        // Keep editing available if a lazy chunk fails; a later explicit
        // command retries the load instead of leaving an unhandled rejection.
        if (this.alive && generation === this.generation) {
          this.requested = undefined;
          this.cancelLoading = undefined;
        }
      },
    );
    return this.loading;
  }

  async ready() {
    const document = this.view.state.doc;
    const ready = this.ensureLanguage();
    const generation = this.generation;
    await ready;
    return (
      this.alive &&
      this.generation === generation &&
      this.view.state.doc === document &&
      this.requested === descriptionFor(this.options.path(), this.view.state) &&
      this.view.state.facet(language) === loadedLanguage(this.requested)
    );
  }

  /** Wait until the syntax tree covers the whole document (fold markers ready). */
  async parsed() {
    const ready = this.ready();
    const generation = this.parseGeneration;
    if (!(await ready) || generation !== this.parseGeneration) return false;
    return this.scheduleFullParse();
  }

  private cancelParsing() {
    this.parseGeneration++;
    this.parseTask = undefined;
    if (this.frame !== undefined) clearTimeout(this.frame);
    this.frame = undefined;
    this.resumeFrame?.();
    this.resumeFrame = undefined;
  }

  cancel() {
    this.command++;
    this.cancelParsing();
    if (this.alive && this.view.state.field(foldingBusy, false))
      this.view.dispatch({ effects: setFoldingBusy.of(false) });
  }

  private pause(delay = 0) {
    return new Promise<void>((resolve) => {
      this.resumeFrame = resolve;
      this.frame = setTimeout(() => {
        this.frame = undefined;
        this.resumeFrame = undefined;
        resolve();
      }, delay);
    });
  }

  fold(all: boolean) {
    this.cancel();
    const ready = this.ensureLanguage();
    const command = ++this.command;
    const document = this.view.state.doc;
    const selection = this.view.state.selection;
    const generation = this.generation;
    const current = () =>
      this.alive &&
      this.command === command &&
      this.generation === generation &&
      this.view.state.doc === document &&
      this.view.state.selection.eq(selection) &&
      this.requested === descriptionFor(this.options.path(), this.view.state);
    this.view.dispatch({ effects: setFoldingBusy.of(true) });
    void (async () => {
      try {
        await ready;
        if (!current()) return;
        if (!(await this.scheduleFullParse()) || !current()) return;
        if (!all) {
          foldCode(this.view);
          return;
        }
        const effects: StateEffect<FoldRange>[] = [];
        // Include inner blocks: expanding an outer block after Fold All still
        // leaves its children folded. Yield between batches for large files.
        for (let number = 1; number <= document.lines;) {
          const start = performance.now();
          let count = 0;
          while (number <= document.lines && count++ < 250 && performance.now() - start < 8) {
            const line = document.line(number++);
            const range = foldable(this.view.state, line.from, line.to);
            if (range && document.lineAt(range.to).number > line.number)
              effects.push(foldEffect.of(range));
          }
          if (number <= document.lines) {
            await this.pause();
            if (!current()) return;
          }
        }
        if (current() && effects.length) this.view.dispatch({ effects });
      } catch (error) {
        if (current()) {
          if (this.options.onError) this.options.onError(error);
          else console.error("Code folding failed", error);
        }
      } finally {
        if (this.alive && this.command === command && this.view.state.field(foldingBusy, false))
          this.view.dispatch({ effects: setFoldingBusy.of(false) });
      }
    })();
    return true;
  }

  destroy() {
    this.alive = false;
    this.cancelLoading?.();
    this.cancelLoading = undefined;
    this.cancel();
    controllers.delete(this.view);
  }
}

const foldingTheme = EditorView.theme({
  ".cm-foldGutter": {
    width: "16px",
    minWidth: "16px",
  },
  ".cm-foldGutter .cm-gutterElement": {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "0",
    cursor: "pointer",
  },
  ".cm-foldMarker": {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "16px",
    height: "16px",
    color: "color-mix(in srgb, var(--color-muted-foreground) 78%, transparent)",
    borderRadius: "3px",
    lineHeight: "0",
    transition: "color 120ms ease, background-color 120ms ease, transform 120ms ease",
  },
  ".cm-foldMarker svg": {
    display: "block",
    width: "16px",
    height: "16px",
  },
  ".cm-foldMarker-closed": {
    transform: "rotate(-90deg)",
  },
  ".cm-foldGutter .cm-gutterElement:hover .cm-foldMarker, .cm-foldMarker:hover": {
    color: "var(--color-foreground)",
    backgroundColor: "color-mix(in srgb, var(--color-accent) 55%, transparent)",
  },
  ".cm-activeLineGutter .cm-foldMarker": {
    color: "var(--color-foreground)",
  },
  ".cm-foldPlaceholder": {
    backgroundColor: "color-mix(in srgb, var(--color-muted) 70%, transparent)",
    color: "var(--color-muted-foreground)",
    border: "1px solid color-mix(in srgb, var(--color-border) 80%, transparent)",
    borderRadius: "4px",
    padding: "0 5px",
    margin: "0 2px",
    fontSize: "0.92em",
    letterSpacing: "0.02em",
    verticalAlign: "baseline",
  },
  ".cm-foldPlaceholder:hover": {
    color: "var(--color-foreground)",
    borderColor: "var(--color-border)",
    backgroundColor: "color-mix(in srgb, var(--color-accent) 45%, var(--color-muted))",
  },
});

/**
 * The parse context retains the state that started the parse, including
 * view callbacks. Detach it with the view. Only the small initial tree can be reused.
 */
export function editorFolding(options: Options, cachedState?: EditorState): Extension {
  // Warm tabs can install the shared grammar with the other extensions,
  // avoiding an extra redraw and a frame without the restored fold markers.
  const cached = cachedState && descriptionFor(options.path(), cachedState);
  const foldTitle = options.translate?.("editor.fold") ?? "Fold line";
  const unfoldTitle = options.translate?.("editor.unfold") ?? "Unfold line";
  return [
    languageConfig.of(loadedLanguage(cached) ?? []),
    codeFolding({
      preparePlaceholder: foldedPlaceholder,
    }),
    foldingBusy,
    foldService.of(indentationFold),
    foldGutter({
      markerDOM: (open) => foldMarker(open, open ? foldTitle : unfoldTitle),
    }),
    EditorState.phrases.of(
      options.translate
        ? {
            "Fold line": options.translate("editor.fold"),
            "Unfold line": options.translate("editor.unfold"),
            "folded code": options.translate("editor.foldedCode"),
            unfold: options.translate("editor.unfold"),
          }
        : {},
    ),
    ViewPlugin.define((view) => new FoldingController(view, options)),
    foldingTheme,
  ];
}

export function foldFileCode(view: EditorView) {
  return controllers.get(view)?.fold(false) ?? false;
}
/** False means the view/document/language changed or its lazy load failed. */
export function awaitEditorLanguage(view: EditorView): Promise<boolean> {
  return controllers.get(view)?.ready() ?? Promise.resolve(false);
}
/** False means the full parse was cancelled, superseded, or failed. */
export function awaitEditorFoldingParsed(view: EditorView): Promise<boolean> {
  return controllers.get(view)?.parsed() ?? Promise.resolve(false);
}
export function foldAllFileCode(view: EditorView) {
  return controllers.get(view)?.fold(true) ?? false;
}
export function unfoldFileCode(view: EditorView) {
  controllers.get(view)?.cancel();
  return unfoldCode(view);
}
export function unfoldAllFileCode(view: EditorView) {
  controllers.get(view)?.cancel();
  return unfoldAll(view);
}

/** Test helper: every line that currently reports a fold range. */
export function countFoldableLines(state: EditorState) {
  let count = 0;
  for (let number = 1; number <= state.doc.lines; number++) {
    const line = state.doc.line(number);
    if (foldable(state, line.from, line.to)) count++;
  }
  return count;
}
