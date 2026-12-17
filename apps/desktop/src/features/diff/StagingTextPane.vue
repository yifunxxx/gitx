<script setup lang="ts">
import { Compartment, EditorState, RangeSet, StateEffect, Transaction } from "@codemirror/state";
import { historyKeymap, indentWithTab, isolateHistory } from "@codemirror/commands";
import { Decoration, EditorView, keymap, lineNumbers, WidgetType } from "@codemirror/view";
import { onBeforeUnmount, ref, watch } from "vue";
import { createFileEditorState } from "@/features/file/fileEditorState";
import { editorEditing, fileDefaultKeymap } from "@/features/editor/editorEditing";
import { lightweightEditorHighlights } from "@/features/editor/lightweightHighlight";
import { fileTheme } from "@/features/editor/editorThemes";
import { parseSource, restoreEndings, sourceSnapshot, type SourceSnapshot } from "@/components/common/preservedText";
import type { StagingEdit } from "./stagingBlockEdit";
import type { StagingCell, StagingRow } from "./stagingRows";

type Button = { label: string; action: string; disabled: boolean; run: () => void };

const props = defineProps<{
  title: string;
  path: string;
  text: string | null;
  rows: StagingRow[];
  side: 0 | 1 | 2;
  selected: number;
  editable: boolean;
  buttons: Map<number, Button[]>;
}>();
const emit = defineEmits<{ edit: [source: SourceSnapshot]; save: []; scroll: [top: number]; focus: [] }>();
const host = ref<HTMLElement>();
const presentation = new Compartment();
const editability = new Compartment();
const accessibleName = new Compartment();
let view: EditorView | undefined;
let syncing = false;
const rowHeight = 21;

function makeButton(data: Button) {
  const button = document.createElement("button");
  button.className = "cm-staging-arrow";
  button.dataset.stagingAction = data.action;
  button.type = "button";
  button.disabled = data.disabled;
  button.title = data.label;
  button.setAttribute("aria-label", data.label);
  button.textContent = data.action === "stage" ? "←" : "→";
  button.addEventListener("mousedown", event => event.preventDefault());
  button.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); data.run(); });
  return button;
}
class Buttons extends WidgetType {
  constructor(readonly controls: Button[]) { super(); }
  toDOM() {
    const node = document.createElement("span");
    node.className = "cm-staging-actions";
    node.append(...this.controls.map(makeButton));
    return node;
  }
}
class Gap extends WidgetType {
  constructor(readonly controls: Button[][]) { super(); }
  eq(other: Gap) { return this.controls.length === other.controls.length && this.controls.every((row, i) => !row.length && !other.controls[i]?.length); }
  get estimatedHeight() { return this.controls.length * rowHeight; }
  toDOM() {
    const node = document.createElement("div");
    node.className = "cm-staging-gap";
    node.setAttribute("aria-hidden", String(this.controls.every(row => !row.length)));
    for (const controls of this.controls) {
      const row = document.createElement("div");
      row.className = "cm-staging-gap-row";
      row.append(...controls.map(makeButton));
      node.appendChild(row);
    }
    node.style.height = `${this.estimatedHeight}px`;
    return node;
  }
}

function lineClass(cell: StagingCell, selected: boolean) {
  const kind = cell.added && cell.removed ? "modify" : cell.added ? "insert" : cell.removed ? "delete" : "";
  return [kind && `cm-staging-${kind}`, selected && "cm-staging-current"].filter(Boolean).join(" ");
}

function paint() {
  if (!view) return;
  const doc = view.state.doc;
  const ranges: ReturnType<Decoration["range"]>[] = [];
  let gaps: Button[][] = [];
  for (let row = 0; row < props.rows.length; row++) {
    const cell = props.rows[row]![props.side];
    const buttons = props.buttons.get(row) ?? [];
    if (!cell || cell.number > doc.lines) { gaps.push(buttons); continue; }
    const line = doc.line(cell.number);
    if (gaps.length) {
      ranges.push(Decoration.widget({ widget: new Gap(gaps), side: -1, block: true }).range(line.from));
      gaps = [];
    }
    if (buttons.length) ranges.push(Decoration.widget({ widget: new Buttons(buttons), side: 1 }).range(line.to));
    const cls = lineClass(cell, row === props.selected);
    if (cls) ranges.push(Decoration.line({ class: cls }).range(line.from));
    for (const mark of cell.marks) {
      const from = Math.min(line.length, mark.from), to = Math.min(line.length, mark.to);
      if (from < to) ranges.push(Decoration.mark({ class: "cm-staging-mark" }).range(line.from + from, line.from + to));
    }
  }
  if (gaps.length) ranges.push(Decoration.widget({ widget: new Gap(gaps), side: 1, block: true }).range(doc.length));
  view.dispatch({ effects: presentation.reconfigure(EditorView.decorations.of(Decoration.set(ranges, true))) });
}

function syncText() {
  if (!view) return;
  const text = props.text ?? "";
  if (sourceSnapshot(view.state).text !== text) {
    const source = parseSource(text);
    syncing = true;
    try {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: source.doc },
        effects: restoreEndings.of(source.endings),
        annotations: Transaction.addToHistory.of(false),
      });
      // Default endings must also follow a newly loaded baseline.
      if (sourceSnapshot(view.state).text !== text) mount();
    } finally { syncing = false; }
  }
  paint();
}

function editExtensions() {
  return [EditorState.readOnly.of(!props.editable), EditorView.editable.of(props.editable)];
}
function mount() {
  if (!host.value) return;
  const oldTop = view?.scrollDOM.scrollTop ?? 0;
  const focused = view?.hasFocus;
  view?.destroy();
  const base = createFileEditorState(props.text ?? "");
  view = new EditorView({ parent: host.value, state: base.update({ effects: paneExtensions() }).state });
  view.scrollDOM.scrollTop = oldTop;
  if (focused && props.editable) view.focus();
  paint();
}
function paneExtensions() {
  return appendConfig.of([
    lineNumbers(), fileTheme, presentation.of([]), editability.of(editExtensions()),
    accessibleName.of(EditorView.contentAttributes.of({ "aria-label": props.title })),
    lightweightEditorHighlights({ filePath: props.path }),
    editorEditing(() => props.path),
    keymap.of([{ key: "Mod-s", preventDefault: true, run: () => { emit("save"); return true; } },
      indentWithTab, ...fileDefaultKeymap, ...historyKeymap]),
    EditorView.updateListener.of(update => {
      if (update.focusChanged && update.view.hasFocus) emit("focus");
      if (update.docChanged && !syncing && props.editable) emit("edit", sourceSnapshot(update.state));
    }),
    EditorView.domEventHandlers({ scroll: (_event, editor) => { emit("scroll", editor.scrollDOM.scrollTop); } }),
  ]);
}
const appendConfig = StateEffect.appendConfig;
function scrollTo(top: number) {
  if (view && Math.abs(view.scrollDOM.scrollTop - top) > 0.5) view.scrollDOM.scrollTop = top;
}
/** Keep a transfer in the destination's undo stack, with exact line breaks. */
function transfer(expected: string, edit: StagingEdit): SourceSnapshot | undefined {
  if (!view || sourceSnapshot(view.state).text !== expected) return;
  const { doc, endings } = parseSource(edit.insert);
  const mapped = [];
  for (const cursor = endings.iter(); cursor.value; cursor.next())
    mapped.push(cursor.value.range(edit.from + cursor.from, edit.from + cursor.to));
  syncing = true;
  try {
    view.dispatch({
      changes: { from: edit.from, to: edit.to, insert: doc },
      effects: restoreEndings.of(RangeSet.of(mapped)),
      annotations: isolateHistory.of("full"),
      userEvent: "input.git",
    });
    return sourceSnapshot(view.state);
  } finally { syncing = false; }
}
defineExpose({ scrollTo, transfer, focus: () => view?.focus() });
watch(host, mount, { flush: "post" });
watch(() => props.path, mount);
watch(() => [props.text, props.rows, props.selected, props.buttons] as const, syncText);
watch(() => props.editable, () => view?.dispatch({ effects: editability.reconfigure(editExtensions()) }));
watch(() => props.title, () => view?.dispatch({ effects: accessibleName.reconfigure(EditorView.contentAttributes.of({ "aria-label": props.title })) }));
onBeforeUnmount(() => { view?.destroy(); view = undefined; });
</script>

<template><div ref="host" class="staging-text-pane min-h-0 min-w-0 overflow-hidden" /></template>

<style scoped>
.staging-text-pane :deep(.cm-scroller) { line-height: 21px; }
.staging-text-pane :deep(.cm-content), .staging-text-pane :deep(.cm-gutter) { padding-block: 0; tab-size: 4; }
.staging-text-pane :deep(.cm-line) { min-height: 21px; }
.staging-text-pane :deep(.cm-staging-gap) { background: repeating-linear-gradient(-45deg, transparent 0 4px, rgb(var(--muted-foreground) / .10) 4px 5px); }
.staging-text-pane :deep(.cm-staging-insert) { background: rgb(var(--diff-insert-bg)); }
.staging-text-pane :deep(.cm-staging-delete) { background: rgb(var(--diff-delete-bg)); }
.staging-text-pane :deep(.cm-staging-modify) { background: rgb(var(--diff-modify-bg)); }
.staging-text-pane :deep(.cm-staging-mark) { background: rgb(var(--diff-word-insert)); border-radius: 2px; }
.staging-text-pane :deep(.cm-staging-delete .cm-staging-mark) { background: rgb(var(--diff-word-delete)); }
.staging-text-pane :deep(.cm-staging-current) { outline: 1px solid rgb(var(--ring)); outline-offset: -1px; }
.staging-text-pane :deep(.cm-staging-actions) { float: inline-end; }
.staging-text-pane :deep(.cm-staging-gap-row) { display: flex; justify-content: end; height: 21px; }
.staging-text-pane :deep(.cm-staging-arrow) { height: 20px; width: 22px; color: rgb(var(--gutter-modified)); border-radius: 4px; }
.staging-text-pane :deep(.cm-staging-arrow[data-staging-action="stage"]) { color: rgb(var(--gutter-added)); }
.staging-text-pane :deep(.cm-staging-arrow[data-staging-action="revert"]) { color: rgb(var(--gutter-deleted)); }
.staging-text-pane :deep(.cm-staging-arrow:hover:not(:disabled)) { background: rgb(var(--hover-surface)); }
.staging-text-pane :deep(.cm-staging-arrow:disabled) { opacity: .45; }
</style>
