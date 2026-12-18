import {
  acceptCompletion, autocompletion, closeCompletion, completionStatus, pickedCompletion,
  selectedCompletionIndex, setSelectedCompletion, type Completion, type CompletionContext,
} from "@codemirror/autocomplete";
import { isolateHistory } from "@codemirror/commands";
import { EditorSelection, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";

const pathToken = /[\p{L}\p{M}\p{N}_.\/-]+$/u;
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

function findMatch(label: string, query: string): number[] | null {
  const lower = label.toLowerCase();
  const start = lower.indexOf(query);
  if (start >= 0) return Array.from({ length: query.length }, (_, i) => start + i);
  const matches: number[] = [];
  for (let i = 0; i < lower.length && matches.length < query.length; i++) {
    const boundary = i === 0 || /[\/_. -]/.test(label[i - 1]!) ||
      (label[i] !== lower[i] && label[i - 1] === lower[i - 1]);
    if (lower[i] === query[matches.length] && (boundary || i === (matches.at(-1) ?? -2) + 1)) matches.push(i);
  }
  return matches.length === query.length ? matches : null;
}

export function pathCompletionItems(paths: readonly string[], fragment: string, explicit: boolean) {
  const query = fragment.toLowerCase();
  if (fragment.length > 200 || (!explicit && (fragment.length < 5 || !/[\p{L}\p{N}_]$/u.test(fragment)))) return [];
  const labels = new Set(explicit ? paths : paths.map(nameOf));
  return [...labels].flatMap((label) => {
    if (!explicit && !label.toLowerCase().startsWith(query)) return [];
    const match = findMatch(label, query);
    if (!match) return [];
    const name = nameOf(label).toLowerCase();
    return [{ label, match, rank: name.startsWith(query) ? 0 : name.includes(query) ? 1 : 2 }];
  }).sort((a, b) => a.rank - b.rank || (query ? a.label.localeCompare(b.label) :
    nameOf(a.label).localeCompare(nameOf(b.label)) || a.label.localeCompare(b.label)));
}

const gitTrailer = /^(?:co-authored-by|signed-off-by|reviewed-by|acked-by|tested-by):/i;

function trailerContext(context: CompletionContext) {
  const line = context.state.doc.lineAt(context.pos);
  const beforeCaret = line.text.slice(0, context.pos - line.from);
  const key = gitTrailer.exec(beforeCaret)?.[0];
  if (!key) return null;
  return { from: line.from + key.length, value: beforeCaret.slice(key.length) };
}

function trailerItems(identities: readonly string[], fragment: string) {
  const query = fragment.trim().toLowerCase();
  const labels = new Set(identities.map((identity) => identity.trim()).filter((identity) => /^[^<>\r\n]+ <[^<>\s]+>$/.test(identity)));
  return [...labels].flatMap((label) => {
    const match = findMatch(label, query);
    const lower = label.toLowerCase();
    return match ? [{ label, match, rank: lower.startsWith(query) ? 0 : lower.includes(query) ? 1 : 2 }] : [];
  }).sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));
}

export function commitMessageCompletion(
  paths: () => readonly string[],
  authors: () => Promise<readonly string[]> | readonly string[],
) {
  let selectFirst = false;

  function result(
    context: CompletionContext,
    items: { label: string; match: number[] }[],
    from: number,
    autoSelect: boolean,
    isTrailer = false,
  ) {
    if (context.aborted || !items.length) return null;
    selectFirst = autoSelect;
    const matches = new Map(items.map(({ label, match }) => [label, match.flatMap((i) => [i, i + 1])]));
    return {
      from,
      filter: false as const,
      options: items.map(({ label }): Completion => ({
        label,
        apply(view, option, from, to) {
          const insert = isTrailer ? ` ${option.label}` : option.label;
          // Replace the remainder of the current trailer line, including text right of the caret.
          const end = isTrailer ? view.state.doc.lineAt(from).to : to;
          view.dispatch({
            changes: { from, to: end, insert },
            selection: EditorSelection.cursor(from + insert.length),
            annotations: [isolateHistory.of("full"), pickedCompletion.of(option)],
            userEvent: "input.complete",
          });
        },
      })),
      getMatch: (option: Completion) => matches.get(option.label) ?? [],
    };
  }

  const source = (context: CompletionContext) => {
    if (context.view?.composing || !context.state.selection.main.empty) return null;
    const trailer = trailerContext(context);
    if (trailer) {
      const withAuthors = (identities: readonly string[]) => {
        const items = trailerItems(identities, trailer.value);
        // A completed identity should not reopen the list as the editor catches up.
        if (items.length === 1 && items[0]?.label === trailer.value.trim()) return null;
        return result(context, items, trailer.from, true, true);
      };
      const identities = authors();
      if (!(identities instanceof Promise)) return withAuthors(identities);
      context.addEventListener("abort", () => undefined, { onDocChange: true });
      return identities.then(withAuthors);
    }
    const fragment = context.matchBefore(pathToken);
    const text = fragment?.text ?? "";
    const items = pathCompletionItems(paths(), text, context.explicit);
    if (items.length === 1 && items[0]?.label === text) return null;
    return result(context, items, fragment?.from ?? context.pos, context.explicit);
  };
  return [
    autocompletion({ override: [source], selectOnOpen: false, maxRenderedOptions: 30,
      interactionDelay: 0, tooltipClass: () => "gitx-commit-completion" }),
    Prec.highest(keymap.of([{ key: "Tab", run: acceptCompletion }])),
    EditorView.updateListener.of(({ view, state }) => {
      if (!selectFirst || completionStatus(state) !== "active") return;
      selectFirst = false;
      if (selectedCompletionIndex(state) !== null) return;
      const expected = state;
      queueMicrotask(() => {
        if (view.state === expected && view.dom.isConnected && !view.composing)
          view.dispatch({ effects: setSelectedCompletion(0) });
      });
    }),
  ];
}

export { closeCompletion };
