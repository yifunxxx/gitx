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
  unfoldAll,
  unfoldCode,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { cancellableWait } from "@/lib/cancellableWait";

type FoldRange = { from: number; to: number };
const languageConfig = new Compartment();
const setLoadedLanguage = StateEffect.define<LanguageDescription | null>();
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
const loadedLanguage = StateField.define<LanguageDescription | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects)
      if (effect.is(setLoadedLanguage)) value = effect.value;
    return value;
  },
});

/** State survives removing FileViewer's view callbacks when a tab is hidden. */
export const editorFoldingState: Extension = [foldState, loadedLanguage, languageConfig.of([])];

const indentCache = new WeakMap<Text, { tabSize: number; ranges: Map<number, FoldRange | null> }>();
const MAX_INDENT_LINES = 5000;
const MAX_INDENT_CHARS = 200_000;

function indentation(text: string, tabSize: number) {
  let width = 0;
  for (const char of text) {
    if (char === " ") width++;
    else if (char === "\t") width += tabSize - (width % tabSize);
    else break;
  }
  return width;
}

// This fallback is for unknown files and legacy stream modes. Parsed languages
// use their own fold nodes, so braces in strings/comments cannot create folds.
function indentationFold(state: EditorState, from: number, to: number): FoldRange | null {
  const parser = state.facet(language);
  if (parser && !(parser instanceof StreamLanguage)) return null;
  let entry = indentCache.get(state.doc);
  if (!entry || entry.tabSize !== state.tabSize) {
    entry = { tabSize: state.tabSize, ranges: new Map() };
    indentCache.set(state.doc, entry);
  }
  const cache = entry.ranges;
  if (cache.has(from)) return cache.get(from)!;
  const first = state.doc.lineAt(from);
  // Apply the same budget to the candidate itself before scanning its text.
  // The gutter also asks about blank lines repeatedly within one document.
  if (first.to - from > MAX_INDENT_CHARS || !first.text.trim()) {
    cache.set(from, null);
    return null;
  }
  const stack = [{ from, to, indent: indentation(first.text, state.tabSize) }];
  let lastEnd = to;
  const finish = (end: number, indent: number) => {
    while (stack.length && stack.at(-1)!.indent >= indent) {
      const item = stack.pop()!;
      cache!.set(item.from, end > item.to ? { from: item.to, to: end } : null);
    }
  };
  for (let number = first.number + 1; number <= state.doc.lines; number++) {
    const line = state.doc.line(number);
    if (number - first.number > MAX_INDENT_LINES || line.to - from > MAX_INDENT_CHARS) {
      // Never hide a truncated block. Nested completed blocks remain usable.
      for (const item of stack) cache.set(item.from, null);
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
  return /^\s*[[{]/u.test(prefix)
    ? LanguageDescription.matchLanguageName(languages, "JSON")
    : null;
}

type Options = {
  path: () => string;
  translate?: (key: string) => string;
  onError?: (error: unknown) => void;
};
const controllers = new WeakMap<EditorView, FoldingController>();

class FoldingController {
  private alive = true;
  private requested: LanguageDescription | null | undefined;
  private loading: Promise<void> = Promise.resolve();
  private cancelLoading: (() => void) | undefined;
  private generation = 0;
  private command = 0;
  private scheduled = false;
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
  }

  private scheduleLanguage() {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (this.alive) this.ensureLanguage();
    });
  }

  private ensureLanguage() {
    const wanted = descriptionFor(this.options.path(), this.view.state);
    if (wanted === this.requested) return this.loading;
    this.cancel();
    this.cancelLoading?.();
    this.cancelLoading = undefined;
    this.requested = wanted;
    const generation = ++this.generation;
    if (this.view.state.field(loadedLanguage) === wanted) return (this.loading = Promise.resolve());
    // Clear obsolete language immediately on rename. Fold positions themselves
    // remain document state; switching language must not change text or history.
    this.view.dispatch({
      effects: [languageConfig.reconfigure([]), setLoadedLanguage.of(null)],
    });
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
          effects: [
            languageConfig.reconfigure(result.value.language),
            setLoadedLanguage.of(wanted),
          ],
        });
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
      this.view.state.field(loadedLanguage) === this.requested
    );
  }

  cancel() {
    this.command++;
    if (this.frame !== undefined) clearTimeout(this.frame);
    this.frame = undefined;
    this.resumeFrame?.();
    this.resumeFrame = undefined;
    if (this.alive && this.view.state.field(foldingBusy, false))
      this.view.dispatch({ effects: setFoldingBusy.of(false) });
  }

  private pause() {
    return new Promise<void>((resolve) => {
      this.resumeFrame = resolve;
      this.frame = setTimeout(() => {
        this.frame = undefined;
        this.resumeFrame = undefined;
        resolve();
      }, 0);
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
        const parser = this.view.state.facet(language);
        if (parser && !(parser instanceof StreamLanguage)) {
          while (!forceParsing(this.view, document.length, 12)) {
            await this.pause();
            if (!current()) return;
          }
        }
        if (!current()) return;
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
  ".cm-foldGutter .cm-gutterElement": { cursor: "pointer", padding: "0 3px" },
  ".cm-foldGutter .cm-gutterElement:hover": { color: "var(--color-foreground)" },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--color-muted)",
    color: "var(--color-muted-foreground)",
    border: "1px solid var(--color-border)",
    borderRadius: "3px",
    padding: "0 4px",
  },
});

/** View-only UI and callbacks; language and folded ranges live outside it. */
export function editorFolding(options: Options): Extension {
  return [
    codeFolding(),
    foldingBusy,
    foldService.of(indentationFold),
    foldGutter({ openText: "⌄", closedText: "›" }),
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
