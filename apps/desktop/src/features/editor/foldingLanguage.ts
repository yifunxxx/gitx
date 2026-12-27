import { DocInput, LRLanguage, type Language } from "@codemirror/language";
import type { Text } from "@codemirror/state";

// Keep at most one small initial tree per immutable document and grammar.
// A LanguageState or ParseContext would also keep the originating editor alive.
const MAX_CACHED_CHARS = 8192;
const grammars = new WeakMap<LRLanguage, LRLanguage>();
type InitialTree = {
  stop: number | null;
  parsedPos: number;
  tree: ReturnType<LRLanguage["parser"]["parse"]>;
};

export function foldingLanguage(grammar: Language) {
  // Mixed languages may still be waiting for an embedded parser to load.
  if (!(grammar instanceof LRLanguage) || grammar.allowsNesting) return grammar;
  const existing = grammars.get(grammar);
  if (existing) return existing;

  const trees = new WeakMap<Text, InitialTree>();
  const language = grammar.configure({
    wrap(inner, input, fragments, ranges) {
      if (
        !(input instanceof DocInput) ||
        fragments.length ||
        ranges.length !== 1 ||
        ranges[0]?.from !== 0 ||
        ranges[0].to !== input.length
      )
        return inner;
      let cached = trees.get(input.doc);
      let restoredPos: number | undefined;
      return {
        get parsedPos() {
          return restoredPos ?? inner.parsedPos;
        },
        get stoppedAt() {
          return inner.stoppedAt;
        },
        stopAt(pos) {
          inner.stopAt(pos);
        },
        advance() {
          // The parser can finish a node beyond its stop position. Reuse only
          // an identical request, never infer the limit from the tree length.
          if (cached && cached.stop === inner.stoppedAt) {
            restoredPos = cached.parsedPos;
            return cached.tree;
          }
          cached = undefined;
          const tree = inner.advance();
          if (tree && tree.length <= MAX_CACHED_CHARS)
            trees.set(input.doc, { stop: inner.stoppedAt, parsedPos: inner.parsedPos, tree });
          return tree;
        },
      };
    },
  });
  grammars.set(grammar, language);
  return language;
}
