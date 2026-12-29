<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { defaultKeymap, history, historyKeymap, isolateHistory } from "@codemirror/commands";
import { EditorSelection, EditorState, Transaction } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { closeCompletion, commitMessageCompletion } from "./commitMessageCompletion";
import { insideCodeFence, reflowCommitBody, typingBreak } from "./commitMessageFormatting";

const props = defineProps<{
  modelValue: string;
  placeholder: string;
  ariaLabel: string;
  margin?: number;
  wrapColumn?: number;
  completionPaths?: readonly string[];
  completionScope?: string | null;
  loadCompletionAuthors?: () => Promise<readonly string[]> | readonly string[];
}>();
const emit = defineEmits<{
  "update:modelValue": [value: string];
  submit: [push: boolean];
}>();
const host = ref<HTMLElement | null>(null);
let view: EditorView | null = null;

function handleShortcut(event: KeyboardEvent) {
  if (
    event.key !== "Enter" ||
    event.metaKey === event.ctrlKey ||
    event.shiftKey ||
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    view?.composing
  )
    return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) emit("submit", event.altKey);
}

onMounted(() => {
  if (!host.value) return;
  view = new EditorView({
    parent: host.value,
    state: EditorState.create({
      doc: props.modelValue,
      extensions: [
        EditorView.lineWrapping,
        EditorState.transactionFilter.of((tx) => {
          if (!props.wrapColumn || !tx.docChanged || view?.composing ||
              !(tx.isUserEvent("input.type") || tx.isUserEvent("input.paste")) ||
              tx.isUserEvent("input.type.compose") || tx.newSelection.ranges.length !== 1) return tx;
          const cursor = tx.newSelection.main.head;
          const line = tx.newDoc.lineAt(cursor);
          if (line.number === 1) return tx;
          const offset = typingBreak(line.text, props.wrapColumn, cursor - line.from);
          if (offset < 1 || insideCodeFence(tx.newDoc.sliceString(0, line.from))) return tx;
          const from = line.from + offset;
          return [tx, { changes: { from, to: from + 1, insert: "\n" }, sequential: true }];
        }),
        history(),
        commitMessageCompletion(
          () => props.completionPaths ?? [],
          () => props.loadCompletionAuthors?.() ?? [],
        ),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        placeholder(props.placeholder),
        EditorView.contentAttributes.of({
          role: "textbox",
          "aria-label": props.ariaLabel,
          "aria-multiline": "true",
          spellcheck: "true",
          "data-gitx-commit-message": "true",
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) emit("update:modelValue", update.state.doc.toString());
        }),
        EditorView.theme({
          "&": {
            height: "100%",
            minHeight: "40px",
            backgroundColor: "transparent",
            fontSize: "12.5px",
          },
          ".cm-scroller": { fontFamily: "var(--font-mono)", overflow: "auto" },
          ".cm-content": { minHeight: "40px", padding: "8px 12px" },
          ".cm-line": { padding: "0" },
          "&.cm-focused": { outline: "none" },
          ".cm-placeholder": { color: "rgb(var(--muted-foreground))" },
        }),
      ],
    }),
  });
});

watch(
  () => props.modelValue,
  (value) => {
    if (!view || view.state.doc.toString() === value) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      annotations: Transaction.addToHistory.of(false),
    });
  },
);

watch([() => props.completionPaths, () => props.completionScope], () => {
  if (view) closeCompletion(view);
});

onBeforeUnmount(() => {
  view?.destroy();
  view = null;
});
function addSubjectSeparator() {
  if (!view || view.composing || view.state.doc.lines < 2 || !view.state.doc.line(2).text.trim())
    return;
  const start = view.state.doc.line(2).from;
  view.dispatch({
    changes: { from: start, insert: "\n" },
    annotations: isolateHistory.of("full"),
    userEvent: "input",
  });
  view.focus();
}

function reformatBody(limit: number) {
  if (!view || view.composing) return;
  const previous = view.state.doc.toString();
  const formatted = reflowCommitBody(previous, limit);
  if (formatted === previous) return;
  const start = view.state.doc.line(2).from;
  const priorCaret = view.state.selection.main.head;
  // Replace only body text and keep the caret, bounded to the new length.
  view.dispatch({
    changes: { from: start, to: previous.length, insert: formatted.slice(start) },
    selection: EditorSelection.cursor(Math.min(priorCaret, formatted.length)),
    annotations: isolateHistory.of("full"),
  });
  view.focus();
}

defineExpose({ focus: () => view?.focus(), addSubjectSeparator, reformatBody });
</script>

<template>
  <div
    ref="host"
    class="commit-message-field min-h-[40px] flex-1 border-y bg-background focus-within:border-ring"
    data-commit-message-editor
    :data-message-margin="margin"
    :style="margin ? { '--commit-message-margin': `${margin}ch` } : undefined"
    @keydown.capture="handleShortcut"
  />
</template>

<style scoped>
.commit-message-field[data-message-margin] :deep(.cm-content) {
  background-image: linear-gradient(to right, rgb(var(--border)), rgb(var(--border)));
  background-repeat: no-repeat;
  background-size: 1px 100%;
  background-position: calc(12px + var(--commit-message-margin)) 0;
}
.commit-message-field :deep(.gitx-commit-completion) {
  z-index: 50;
  max-width: min(360px, 85vw);
  overflow: hidden;
  padding: 4px;
  border: 1px solid rgb(var(--border));
  border-radius: 8px;
  background: rgb(var(--popover));
  color: rgb(var(--popover-foreground));
  box-shadow: 0 8px 24px rgb(0 0 0 / 20%);
}
.commit-message-field :deep(.gitx-commit-completion ul) {
  max-height: 192px;
  min-width: 100px;
  font-family: var(--font-mono);
  font-size: 12px;
}
.commit-message-field :deep(.gitx-commit-completion ul li) {
  height: 24px;
  line-height: 24px;
  padding: 0 6px;
  border-radius: 4px;
}
.commit-message-field :deep(.gitx-commit-completion ul li[aria-selected]),
.commit-message-field :deep(.gitx-commit-completion ul li:hover) {
  background: rgb(var(--accent));
  color: rgb(var(--accent-foreground));
}
.commit-message-field :deep(.gitx-commit-completion .cm-completionMatchedText) {
  color: rgb(var(--accent-ink));
  font-weight: 600;
  text-decoration: none;
}
</style>
