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

export function commitPathCompletion(paths: () => readonly string[]) {
  let selectFirst = false;
  const source = (context: CompletionContext) => {
    if (context.view?.composing || !context.state.selection.main.empty) return null;
    const fragment = context.matchBefore(pathToken);
    const text = fragment?.text ?? "";
    selectFirst = context.explicit;
    const items = pathCompletionItems(paths(), text, context.explicit);
    if (!items.length || (items.length === 1 && items[0]?.label === text)) return null;
    const matches = new Map(items.map(({ label, match }) => [label, match.flatMap((i) => [i, i + 1])]));
    return {
      from: fragment?.from ?? context.pos,
      filter: false,
      options: items.map(({ label }): Completion => ({
        label,
        apply(view, option, from, to) {
          view.dispatch({
            changes: { from, to, insert: option.label },
            selection: EditorSelection.cursor(from + option.label.length),
            annotations: [isolateHistory.of("full"), pickedCompletion.of(option)],
            userEvent: "input.complete",
          });
        },
      })),
      getMatch: (option: Completion) => matches.get(option.label) ?? [],
    };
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
