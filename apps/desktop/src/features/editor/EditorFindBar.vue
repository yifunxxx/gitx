<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import type { EditorView } from "@codemirror/view";
import { useI18n } from "vue-i18n";
import { ChevronDown, ChevronRight, ChevronUp, Replace, ReplaceAll, X } from "@lucide/vue";
import {
  extractSearchSeed,
  findAllMatches,
  pickInitialMatchIndex,
  setSearchHighlights,
  type SearchMatch,
} from "./editorSearch";

const props = defineProps<{
  getView: () => EditorView | null | undefined;
  editable?: boolean;
}>();

function resolveTranslator(): (key: string) => string {
  try {
    return useI18n().t;
  } catch {
    return (key: string) => key;
  }
}

const t = resolveTranslator();

const open = ref(false);
const showReplace = ref(false);
const query = ref("");
const replacement = ref("");
const caseSensitive = ref(false);
const wholeWord = ref(false);
const regex = ref(false);
const matches = ref<SearchMatch[]>([]);
const truncated = ref(false);
const error = ref<string | null>(null);
const activeIndex = ref(-1);

const findInput = ref<HTMLInputElement | null>(null);
const replaceInput = ref<HTMLInputElement | null>(null);

const countLabel = computed(() => {
  if (!query.value) return "";
  if (error.value) return t("editor.searchInvalidRegex");
  if (!matches.value.length) return t("editor.searchNoResults");
  const total = truncated.value ? `${matches.value.length}+` : String(matches.value.length);
  return `${activeIndex.value + 1} / ${total}`;
});

function syncHighlights(view: EditorView | null | undefined) {
  if (!view) return;
  view.dispatch({
    effects: setSearchHighlights.of({
      matches: open.value ? matches.value : [],
      activeIndex: open.value ? activeIndex.value : -1,
    }),
  });
}

function jumpToMatch(index: number, focusSelection = true) {
  const view = props.getView();
  if (!view || !matches.value.length) return;
  const normalized = ((index % matches.value.length) + matches.value.length) % matches.value.length;
  activeIndex.value = normalized;
  const hit = matches.value[normalized]!;
  view.dispatch({
    effects: setSearchHighlights.of({
      matches: matches.value,
      activeIndex: normalized,
    }),
    ...(focusSelection
      ? {
          selection: { anchor: hit.from, head: hit.to },
          scrollIntoView: true,
        }
      : {}),
  });
}

function recompute(jumpFromCursor = false) {
  const view = props.getView();
  if (!view || !open.value) {
    matches.value = [];
    activeIndex.value = -1;
    error.value = null;
    truncated.value = false;
    syncHighlights(view);
    return;
  }
  const res = findAllMatches(view.state.doc.toString(), query.value, {
    caseSensitive: caseSensitive.value,
    wholeWord: wholeWord.value,
    regex: regex.value,
  });
  matches.value = res.matches;
  truncated.value = res.truncated;
  error.value = res.error;

  if (!res.matches.length) {
    activeIndex.value = -1;
    syncHighlights(view);
    return;
  }

  if (jumpFromCursor) {
    const idx = pickInitialMatchIndex(res.matches, view.state.selection.main.from);
    jumpToMatch(idx, true);
  } else {
    const nextIdx =
      activeIndex.value >= 0 && activeIndex.value < res.matches.length
        ? activeIndex.value
        : pickInitialMatchIndex(res.matches, view.state.selection.main.from);
    activeIndex.value = nextIdx;
    syncHighlights(view);
  }
}

async function openBar(mode: "find" | "replace" = "find", explicitSeed?: string) {
  const view = props.getView();
  if (!view) return;
  const seed = explicitSeed ?? extractSearchSeed(view.state, query.value);
  query.value = seed;
  open.value = true;
  showReplace.value = mode === "replace" && !!props.editable;
  recompute(false);
  await nextTick();
  if (mode === "replace" && props.editable && seed) {
    replaceInput.value?.focus();
    replaceInput.value?.select();
  } else {
    findInput.value?.focus();
    findInput.value?.select();
  }
}

function closeBar(restoreFocus = true) {
  open.value = false;
  showReplace.value = false;
  matches.value = [];
  activeIndex.value = -1;
  error.value = null;
  const view = props.getView();
  syncHighlights(view);
  if (restoreFocus) view?.focus();
}

function findNext() {
  const view = props.getView();
  if (!view) return;
  if (!open.value) {
    if (!query.value) {
      void openBar("find");
      return;
    }
    open.value = true;
    recompute(false);
  }
  if (!matches.value.length) return;
  jumpToMatch(activeIndex.value + 1, true);
}

function findPrev() {
  const view = props.getView();
  if (!view) return;
  if (!open.value) {
    if (!query.value) {
      void openBar("find");
      return;
    }
    open.value = true;
    recompute(false);
  }
  if (!matches.value.length) return;
  jumpToMatch(activeIndex.value - 1, true);
}

function replaceCurrent() {
  const view = props.getView();
  if (!view || !props.editable || !matches.value.length || activeIndex.value < 0) return;
  const hit = matches.value[activeIndex.value]!;
  view.dispatch({
    changes: { from: hit.from, to: hit.to, insert: replacement.value },
    selection: { anchor: hit.from + replacement.value.length },
    scrollIntoView: true,
    userEvent: "input.replace",
  });
  recompute(true);
}

function replaceAll() {
  const view = props.getView();
  if (!view || !props.editable || !matches.value.length) return;
  const changes = matches.value.map((m) => ({
    from: m.from,
    to: m.to,
    insert: replacement.value,
  }));
  view.dispatch({ changes, userEvent: "input.replaceAll" });
  recompute(false);
}

function onFindKeydown(e: KeyboardEvent) {
  if (e.isComposing) return;
  if (e.key === "Escape") {
    e.preventDefault();
    closeBar(true);
  } else if (e.key === "Enter") {
    e.preventDefault();
    if (e.shiftKey) findPrev();
    else findNext();
  } else if (e.key === "F3") {
    e.preventDefault();
    if (e.shiftKey) findPrev();
    else findNext();
  }
}

function onReplaceKeydown(e: KeyboardEvent) {
  if (e.isComposing) return;
  if (e.key === "Escape") {
    e.preventDefault();
    closeBar(true);
  } else if (e.key === "Enter") {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) replaceAll();
    else replaceCurrent();
  }
}

watch([query, caseSensitive, wholeWord, regex], () => {
  if (open.value) recompute(true);
});

watch(
  () => props.editable,
  (canEdit) => {
    if (!canEdit) showReplace.value = false;
  },
);

defineExpose({
  open: openBar,
  close: closeBar,
  findNext,
  findPrev,
  recompute: () => recompute(false),
  isOpen: open,
});
</script>

<template>
  <div
    v-if="open"
    data-editor-find-bar
    class="flex flex-col gap-1 border-b bg-dbx-chrome px-2 py-1 text-xs"
  >
    <div class="flex flex-wrap items-center gap-1">
      <button
        v-if="editable"
        type="button"
        class="inline-flex h-6 w-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
        :title="t('editor.replace')"
        :aria-label="t('editor.replace')"
        :aria-expanded="showReplace"
        @click="showReplace = !showReplace"
      >
        <ChevronDown v-if="showReplace" class="h-3.5 w-3.5" />
        <ChevronRight v-else class="h-3.5 w-3.5" />
      </button>

      <input
        ref="findInput"
        v-model="query"
        type="text"
        data-editor-find-input
        class="h-6 min-w-[160px] flex-1 max-w-[280px] rounded border border-input bg-background px-2 text-xs text-foreground outline-none focus:border-ring"
        :placeholder="t('editor.findPlaceholder')"
        :aria-label="t('editor.find')"
        @keydown="onFindKeydown"
      />

      <button
        type="button"
        data-editor-find-case
        class="h-6 rounded border px-1.5 font-mono text-[11px] transition-colors"
        :class="
          caseSensitive
            ? 'border-ring bg-accent text-foreground'
            : 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
        "
        :title="t('editor.matchCase')"
        :aria-label="t('editor.matchCase')"
        :aria-pressed="caseSensitive"
        @click="caseSensitive = !caseSensitive"
      >
        Aa
      </button>
      <button
        type="button"
        data-editor-find-word
        class="h-6 rounded border px-1.5 font-mono text-[11px] transition-colors"
        :class="
          wholeWord
            ? 'border-ring bg-accent text-foreground'
            : 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
        "
        :title="t('editor.wholeWord')"
        :aria-label="t('editor.wholeWord')"
        :aria-pressed="wholeWord"
        @click="wholeWord = !wholeWord"
      >
        \b
      </button>
      <button
        type="button"
        data-editor-find-regex
        class="h-6 rounded border px-1.5 font-mono text-[11px] transition-colors"
        :class="
          regex
            ? 'border-ring bg-accent text-foreground'
            : 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
        "
        :title="t('editor.useRegex')"
        :aria-label="t('editor.useRegex')"
        :aria-pressed="regex"
        @click="regex = !regex"
      >
        .*
      </button>

      <span
        data-editor-find-count
        class="min-w-[54px] px-1 text-center text-[11px] tabular-nums"
        :class="error || (query && !matches.length) ? 'text-destructive' : 'text-muted-foreground'"
      >
        {{ countLabel }}
      </span>

      <button
        type="button"
        data-editor-find-prev
        class="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
        :disabled="!matches.length"
        :title="t('editor.findPrev')"
        :aria-label="t('editor.findPrev')"
        @click="findPrev"
      >
        <ChevronUp class="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        data-editor-find-next
        class="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
        :disabled="!matches.length"
        :title="t('editor.findNext')"
        :aria-label="t('editor.findNext')"
        @click="findNext"
      >
        <ChevronDown class="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        data-editor-find-close
        class="ml-auto inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
        :title="t('editor.closeFind')"
        :aria-label="t('editor.closeFind')"
        @click="closeBar(true)"
      >
        <X class="h-3.5 w-3.5" />
      </button>
    </div>

    <div v-if="editable && showReplace" class="flex flex-wrap items-center gap-1 pl-6">
      <input
        ref="replaceInput"
        v-model="replacement"
        type="text"
        data-editor-replace-input
        class="h-6 min-w-[160px] flex-1 max-w-[280px] rounded border border-input bg-background px-2 text-xs text-foreground outline-none focus:border-ring"
        :placeholder="t('editor.replacePlaceholder')"
        :aria-label="t('editor.replace')"
        @keydown="onReplaceKeydown"
      />
      <button
        type="button"
        data-editor-replace-one
        class="inline-flex h-6 items-center gap-1 rounded border border-border px-2 text-[11px] hover:bg-accent disabled:opacity-40"
        :disabled="!matches.length"
        :title="t('editor.replaceCurrent')"
        @click="replaceCurrent"
      >
        <Replace class="h-3 w-3" />
        <span>{{ t("editor.replaceCurrent") }}</span>
      </button>
      <button
        type="button"
        data-editor-replace-all
        class="inline-flex h-6 items-center gap-1 rounded border border-border px-2 text-[11px] hover:bg-accent disabled:opacity-40"
        :disabled="!matches.length"
        :title="t('editor.replaceAll')"
        @click="replaceAll"
      >
        <ReplaceAll class="h-3 w-3" />
        <span>{{ t("editor.replaceAll") }}</span>
      </button>
    </div>
  </div>
</template>
