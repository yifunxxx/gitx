<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, historyKeymap, redo } from "@codemirror/commands";
import { editorChrome } from "@/features/editor/editorChrome";
import { editorSearchHighlight } from "@/features/editor/editorSearch";
import EditorFindBar from "@/features/editor/EditorFindBar.vue";
import { mergeViewConfig } from "./mergeDocument";

const props = defineProps<{
  state: EditorState;
  ownerId: string;
  label: string;
  editable?: boolean;
  disabled?: boolean;
  extensions?: Extension;
}>();
const emit = defineEmits<{ change: [id: string, state: EditorState, docChanged: boolean] }>();
const host = ref<HTMLElement | null>(null);
const findBar = ref<InstanceType<typeof EditorFindBar> | null>(null);
let view: EditorView | undefined;
let resize: ResizeObserver | undefined;
function config() {
  return [
    EditorState.readOnly.of(!props.editable || !!props.disabled),
    EditorView.editable.of(!!props.editable && !props.disabled),
    EditorView.contentAttributes.of({
      "aria-label": props.label,
      "aria-readonly": String(!props.editable || !!props.disabled),
    }),
    lineNumbers(),
    keymap.of([
      {
        key: "Mod-f",
        run: () => {
          void findBar.value?.open("find");
          return true;
        },
        preventDefault: true,
      },
      {
        key: "Mod-h",
        run: () => {
          if (!props.editable || props.disabled) return false;
          void findBar.value?.open("replace");
          return true;
        },
        preventDefault: true,
      },
      {
        key: "F3",
        run: () => {
          findBar.value?.findNext();
          return true;
        },
        preventDefault: true,
      },
      {
        key: "Shift-F3",
        run: () => {
          findBar.value?.findPrev();
          return true;
        },
        preventDefault: true,
      },
      { key: "Mod-Shift-z", run: redo, preventDefault: true },
      ...defaultKeymap,
      ...historyKeymap,
    ]),
    ...editorChrome({ caret: !!props.editable && !props.disabled }),
    ...editorSearchHighlight(),
    props.extensions ?? [],
    EditorView.updateListener.of((update) => {
      if (props.editable) emit("change", props.ownerId, update.state, update.docChanged);
    }),
    EditorView.theme({
      "&": {
        height: "100%",
        fontSize: "12px",
        backgroundColor: "var(--color-background)",
        color: "var(--color-foreground)",
      },
      ".cm-scroller": {
        overflow: "auto",
        fontFamily: "var(--font-mono, monospace)",
        lineHeight: "22px",
      },
      ".cm-content": { padding: "8px 0" },
      ".cm-gutters": {
        backgroundColor: "var(--color-background)",
        color: "var(--color-muted-foreground)",
        borderColor: "var(--color-border)",
      },
      "&.cm-focused": { outline: "none" },
      ".cm-merge-pending": {
        backgroundColor: "rgb(var(--diff-conflict-bg))",
        boxShadow: "inset 3px 0 var(--color-warning)",
      },
      ".cm-merge-accepted": {
        backgroundColor: "rgb(var(--diff-insert-bg))",
        boxShadow: "inset 3px 0 var(--color-success)",
      },
      ".cm-merge-ignored": { opacity: "0.55" },
      ".cm-merge-manual": {
        backgroundColor: "rgb(var(--diff-conflict-bg))",
        boxShadow: "inset 3px 0 var(--color-info)",
      },
      ".cm-merge-actions": { minWidth: "48px", color: "var(--color-foreground)" },
      ".cm-merge-actions .cm-gutterElement": { padding: "0 2px" },
      ".merge-actions": { display: "inline-flex", gap: "2px", verticalAlign: "top" },
      ".merge-action": {
        width: "21px",
        height: "21px",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: "3px",
        cursor: "pointer",
        color: "var(--color-foreground)",
        backgroundColor: "var(--color-muted)",
        border: "1px solid var(--color-border)",
        padding: "0",
        fontSize: "15px",
      },
      ".merge-action:hover:not(:disabled)": { backgroundColor: "var(--color-accent)" },
      ".merge-action:focus-visible": {
        outline: "2px solid var(--color-ring)",
        outlineOffset: "1px",
      },
      ".merge-action:disabled": { cursor: "default", opacity: "0.45" },
      ".merge-action[data-decided=accept]": { color: "var(--color-success)" },
    }),
  ];
}
onMounted(() => {
  if (!host.value) return;
  view = new EditorView({
    parent: host.value,
    state: props.state.update({ effects: mergeViewConfig.reconfigure(config()) }).state,
  });
  resize = new ResizeObserver(() => view?.requestMeasure());
  resize.observe(host.value);
});
watch(
  () => props.state,
  (state) => {
    if (!view || state === view.state) return;
    view.setState(state.update({ effects: mergeViewConfig.reconfigure(config()) }).state);
  },
);
watch(
  () => [props.label, props.disabled, props.extensions],
  () => {
    view?.dispatch({ effects: mergeViewConfig.reconfigure(config()) });
  },
);
defineExpose({ getView: () => view });
onBeforeUnmount(() => {
  if (view && props.editable) {
    // Retain undo data without retaining component callbacks or detached DOM.
    emit(
      "change",
      props.ownerId,
      view.state.update({ effects: mergeViewConfig.reconfigure([]) }).state,
      false,
    );
  }
  resize?.disconnect();
  view?.destroy();
  view = undefined;
});
function handleKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
    const k = event.key.toLowerCase();
    if (k === "f") {
      event.preventDefault();
      event.stopPropagation();
      void findBar.value?.open("find");
    } else if (k === "h" && props.editable && !props.disabled) {
      event.preventDefault();
      event.stopPropagation();
      void findBar.value?.open("replace");
    }
  }
}
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-merge-pane @keydown="handleKeydown">
    <EditorFindBar ref="findBar" :get-view="() => view" :editable="!!editable && !disabled" />
    <div ref="host" class="min-h-0 min-w-0 flex-1 overflow-hidden" />
  </div>
</template>
