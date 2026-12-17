<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { defaultKeymap, history, historyKeymap, isolateHistory } from "@codemirror/commands";
import { EditorState, Transaction } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";

const props = defineProps<{
  modelValue: string;
  placeholder: string;
  ariaLabel: string;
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
    !(event.metaKey || event.ctrlKey) ||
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
        history(),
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

defineExpose({ focus: () => view?.focus(), addSubjectSeparator });
</script>

<template>
  <div
    ref="host"
    class="commit-message-field min-h-[40px] flex-1 border-y bg-background focus-within:border-ring"
    data-commit-message-editor
    @keydown.capture="handleShortcut"
  />
</template>
