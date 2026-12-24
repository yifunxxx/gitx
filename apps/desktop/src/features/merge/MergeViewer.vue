<script setup lang="ts">
import { computed, markRaw, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { undo, redo, undoDepth, redoDepth } from "@codemirror/commands";
import { ChevronUp, ChevronDown, Undo2, Redo2 } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { useConflictsStore } from "@/stores/conflictsStore";
import { parseSource, sourceExtensions } from "@/components/common/preservedText";
import MergeTextPane from "./MergeTextPane.vue";
import { alignment, bindMergeScroll, type Ribbon } from "./mergeAlignment";
import { resultHighlights, sourceDecorations } from "./mergeDecorations";
import {
  mergeRanges,
  mergeViewConfig,
  decideMergeSide,
  decideAllMergeSide,
  pendingMergeCount,
  sourceBlockPositions,
  rangePending,
  type MergeSide,
} from "./mergeDocument";

const conflicts = useConflictsStore();
const { t } = useI18n();
const tab = computed(
  () => conflicts.mergeTabs.find((item) => item.id === conflicts.activeMergeId) ?? null,
);
const ranges = computed(() => tab.value?.mergeState.field(mergeRanges) ?? []);
const remaining = computed(() => (tab.value ? pendingMergeCount(tab.value.mergeState) : 0));
const simple = computed(
  () => ranges.value.filter((r) => r.kind !== "conflict" && rangePending(r)).length,
);
const selected = ref<number | null>(null);
const manualCount = computed(() => ranges.value.filter((range) => range.manual).length);
const ordinal = computed(
  () => ranges.value.findIndex((range) => range.index === selected.value) + 1,
);
type Pane = { getView: () => EditorView | undefined };
const left = ref<Pane | null>(null);
const result = ref<Pane | null>(null);
const right = ref<Pane | null>(null);
const linked = ref(true);
const ribbons = ref<Ribbon[][]>([[], []]);
let scroll: ReturnType<typeof bindMergeScroll> | undefined;
watch(
  () => tab.value?.id,
  async (id, _, cleanup) => {
    scroll?.destroy();
    scroll = undefined;
    let stale = false;
    cleanup(() => {
      stale = true;
    });
    selected.value = ranges.value.find(rangePending)?.index ?? ranges.value[0]?.index ?? null;
    await nextTick();
    const l = left.value?.getView(),
      c = result.value?.getView(),
      r = right.value?.getView();
    if (!id || stale || !l || !c || !r) return;
    scroll = bindMergeScroll(
      [l, c, r],
      () => rows.value,
      () => linked.value,
      (index, side) => {
        const range = byIndex.value.get(index);
        if (!range || (side === 0 ? range.kind === "onlyTheirs" : range.kind === "onlyOurs"))
          return "";
        if (range.manual) return "manual";
        const decision = range[side === 0 ? "ours" : "theirs"];
        return decision === "pending" ? (side === 0 ? "left" : "right") : decision;
      },
      (paths) => (ribbons.value = paths),
    );
    const target = selected.value;
    c.requestMeasure({
      read: () => c.scrollDOM.clientHeight,
      write: (height) =>
        requestAnimationFrame(() => {
          if (
            !stale &&
            height &&
            target !== null &&
            target === selected.value &&
            !c.state.selection.main.head &&
            !c.hasFocus
          )
            reveal(target);
        }),
    });
  },
  { immediate: true },
);
onBeforeUnmount(() => scroll?.destroy());

function sourceState(side: MergeSide) {
  const text =
    tab.value?.merge3?.blocks
      .map((block) => (side === "ours" ? block.oursLines : block.theirsLines).join(""))
      .join("") ?? "";
  const parsed = parseSource(text);
  return markRaw(
    EditorState.create({
      doc: parsed.doc,
      extensions: [sourceExtensions(parsed), mergeViewConfig.of([])],
    }),
  );
}
const leftState = computed(() => sourceState("ours"));
const rightState = computed(() => sourceState("theirs"));
const leftPositions = computed(() =>
  tab.value?.merge3 ? sourceBlockPositions(tab.value.merge3, "ours") : [],
);
const rightPositions = computed(() =>
  tab.value?.merge3 ? sourceBlockPositions(tab.value.merge3, "theirs") : [],
);
const byIndex = computed(
  () => new Map(ranges.value.map((r, i) => [r.index, { ...r, number: i + 1 }])),
);
const rows = computed(() =>
  tab.value
    ? alignment(
        [leftState.value, tab.value.mergeState, rightState.value],
        leftPositions.value,
        rightPositions.value,
      )
    : [],
);
watch([ranges, linked], () => scroll?.refresh(), { flush: "post" });
const middleDecorations = computed(() =>
  resultHighlights(leftState.value, rightState.value, leftPositions.value, rightPositions.value),
);
const numbers = computed(() => new Map(decisions.value.map((r, i) => [r.index, i + 1])));
function label(index: number, side: MergeSide, choice: "accept" | "ignore") {
  const number = numbers.value.get(index);
  return t(choice === "accept" ? "merge.takeBlock" : "merge.ignoreBlock", {
    index: number,
    side: t(side === "ours" ? "merge.leftSide" : "merge.rightSide"),
  });
}
// Changing a result offset alone never changes source buttons or highlights.
const decisions = computed<typeof ranges.value>((previous) => {
  const next = ranges.value;
  return previous &&
    previous.length === next.length &&
    next.every((r, i) => {
      const old = previous[i]!;
      return (
        old.index === r.index &&
        old.kind === r.kind &&
        old.manual === r.manual &&
        old.ours === r.ours &&
        old.theirs === r.theirs
      );
    })
    ? previous
    : next;
});
const leftDecorations = computed(() =>
  sourceDecorations(
    leftState.value,
    rightState.value,
    rightPositions.value,
    leftPositions.value,
    decisions.value,
    "ours",
    !!tab.value?.saving,
    label,
    choose,
  ),
);
const rightDecorations = computed(() =>
  sourceDecorations(
    rightState.value,
    leftState.value,
    leftPositions.value,
    rightPositions.value,
    decisions.value,
    "theirs",
    !!tab.value?.saving,
    label,
    choose,
  ),
);
function updateState(id: string, state: EditorState, docChanged: boolean) {
  const current = conflicts.mergeTabs.find((item) => item.id === id);
  if (!current || current.saving) return;
  if (id === tab.value?.id && (docChanged || state.selection !== current.mergeState.selection)) {
    const head = state.selection.main.head;
    const at = state
      .field(mergeRanges)
      .find((range) => head >= range.from && (head < range.to || range.from === range.to));
    if (at && !docChanged) selected.value = at.index;
  }
  // Selection/scroll only retain state and never serialize the document.
  if (docChanged || state.field(mergeRanges) !== current.mergeState.field(mergeRanges))
    conflicts.updateMergeState(current.id, state);
  else current.mergeState = markRaw(state);
}
function reveal(index: number) {
  const row = rows.value.find((r) => r.index === index);
  if (!row) return;
  selected.value = index;
  const view = result.value?.getView();
  if (view && !tab.value?.saving) view.dispatch({ selection: { anchor: row.spans[1].from } });
  scroll?.reveal(row);
}
function choose(index: number, side: MergeSide, choice: "accept" | "ignore", exclusive: boolean) {
  const current = tab.value,
    view = result.value?.getView();
  if (!current?.merge3 || current.saving || !view) return;
  const spec = decideMergeSide(view.state, current.merge3, index, side, choice, exclusive);
  if (!spec) return;
  const from = view.state.field(mergeRanges).find((r) => r.index === index)!.from;
  view.dispatch({ ...spec, selection: { anchor: from } });
  selected.value = index;
  view.focus();
}
function acceptAll(side: MergeSide | "simple") {
  const current = tab.value,
    view = result.value?.getView();
  if (!current?.merge3 || current.saving || !view) return;
  const spec = decideAllMergeSide(view.state, current.merge3, side);
  if (spec) view.dispatch(spec);
  view.focus();
}
function revealPending() {
  const pending = ranges.value.filter(rangePending);
  const target = pending.find((range) => range.index > (selected.value ?? -1)) ?? pending[0];
  if (target) reveal(target.index);
}
function navigate(direction: number) {
  const index = Math.max(0, Math.min(ranges.value.length - 1, ordinal.value - 1 + direction));
  const target = ranges.value[index];
  if (target) reveal(target.index);
}
function navigationKey(event: KeyboardEvent) {
  if (
    event.key !== "F7" ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.isComposing ||
    event.repeat
  )
    return;
  event.preventDefault();
  event.stopPropagation();
  navigate(event.shiftKey ? -1 : 1);
}
function historyAction(forward: boolean) {
  const view = result.value?.getView();
  if (!view || tab.value?.saving) return;
  (forward ? redo : undo)(view);
  view.focus();
}
</script>

<template>
  <div v-if="tab" class="flex h-full min-h-0 flex-col" @keydown="navigationKey">
    <div class="flex min-h-9 flex-wrap items-center gap-2 border-b bg-dbx-chrome px-2 py-1 text-xs">
      <span class="max-w-48 truncate font-medium" :title="tab.title">{{ tab.title }}</span>
      <span role="status" class="text-muted-foreground">{{
        t("merge.remainingBlocks", { count: remaining - simple, simple })
      }}</span>
      <Button v-if="remaining" size="xs" variant="outline" @click="revealPending">{{
        t("merge.locatePending")
      }}</Button>
      <div class="flex items-center gap-0.5">
        <Button
          size="xs"
          variant="ghost"
          :title="t('merge.previousConflict')"
          :aria-label="t('merge.previousConflict')"
          :disabled="ordinal <= 1"
          @click="navigate(-1)"
          ><ChevronUp class="size-3.5"
        /></Button>
        <span class="min-w-9 text-center tabular-nums">{{ ordinal }}/{{ ranges.length }}</span>
        <Button
          size="xs"
          variant="ghost"
          :title="t('merge.nextConflict')"
          :aria-label="t('merge.nextConflict')"
          :disabled="!ordinal || ordinal >= ranges.length"
          @click="navigate(1)"
          ><ChevronDown class="size-3.5"
        /></Button>
        <Button
          size="xs"
          variant="ghost"
          :title="t('merge.undo')"
          :aria-label="t('merge.undo')"
          :disabled="tab.saving || !undoDepth(tab.mergeState)"
          @click="historyAction(false)"
          ><Undo2 class="size-3.5"
        /></Button>
        <Button
          size="xs"
          variant="ghost"
          :title="t('merge.redo')"
          :aria-label="t('merge.redo')"
          :disabled="tab.saving || !redoDepth(tab.mergeState)"
          @click="historyAction(true)"
          ><Redo2 class="size-3.5"
        /></Button>
      </div>
      <div class="ml-auto flex flex-wrap gap-1">
        <Button
          v-if="simple"
          size="xs"
          variant="outline"
          :disabled="tab.saving"
          @click="acceptAll('simple')"
          >{{ t("merge.applySimple", { count: simple }) }}</Button
        >
        <Button
          size="xs"
          variant="outline"
          :disabled="tab.saving || remaining === simple"
          @click="acceptAll('ours')"
          >{{ t("merge.acceptLeft") }}</Button
        >
        <Button
          size="xs"
          variant="outline"
          :disabled="tab.saving || remaining === simple"
          @click="acceptAll('theirs')"
          >{{ t("merge.acceptRight") }}</Button
        >
        <Button
          size="xs"
          :disabled="tab.saving || conflicts.busy || !ranges.length || remaining > 0"
          @click="conflicts.applyMergeResult(tab.id)"
          >{{ t(tab.saving ? "merge.saving" : "merge.saveResolved") }}</Button
        >
      </div>
    </div>
    <p v-if="tab.error" role="alert" class="border-b px-2 py-1 text-xs text-destructive">
      {{ tab.error }}
    </p>
    <div
      class="flex flex-wrap items-center gap-2 border-b px-2 py-1 text-[11px] text-muted-foreground"
    >
      <label class="flex items-center gap-1 cursor-pointer"
        ><input type="checkbox" v-model="linked" />{{ t("merge.syncScroll") }}</label
      >
      <span>{{ t("merge.inlineHint") }}</span>
      <span v-if="manualCount" class="ml-auto" role="status">{{
        t("merge.manualHint", { count: manualCount })
      }}</span>
    </div>
    <div
      class="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_24px_minmax(0,1fr)_24px_minmax(0,1fr)] bg-border"
    >
      <div class="flex min-h-0 min-w-0 flex-col bg-background">
        <div class="h-7 shrink-0 truncate border-b px-2 py-1 text-xs font-medium">
          <span class="left">●</span> {{ t("merge.leftSide") }} · {{ tab.yoursLabel }}
        </div>
        <MergeTextPane
          :key="tab.id + ':ours'"
          ref="left"
          :owner-id="tab.id"
          :state="leftState"
          :label="tab.yoursLabel"
          :extensions="leftDecorations"
        />
      </div>
      <div class="flex min-h-0 flex-col bg-muted">
        <div class="h-7 border-b bg-background"></div>
        <svg aria-hidden="true" class="w-full min-h-0 flex-1 overflow-hidden">
          <path v-for="r in ribbons[0]" :key="r.index" :d="r.path" :class="'bridge ' + r.status" />
        </svg>
      </div>
      <div class="flex min-h-0 min-w-0 flex-col bg-background">
        <div class="h-7 shrink-0 truncate border-b px-2 py-1 text-xs font-medium">
          {{ t("merge.editableResult") }}
        </div>
        <MergeTextPane
          :key="tab.id + ':result'"
          ref="result"
          :owner-id="tab.id"
          :state="tab.mergeState"
          :label="t('merge.editableResult')"
          editable
          :disabled="tab.saving"
          :extensions="middleDecorations"
          @change="updateState"
        />
      </div>
      <div class="flex min-h-0 flex-col bg-muted">
        <div class="h-7 border-b bg-background"></div>
        <svg aria-hidden="true" class="w-full min-h-0 flex-1 overflow-hidden">
          <path v-for="r in ribbons[1]" :key="r.index" :d="r.path" :class="'bridge ' + r.status" />
        </svg>
      </div>
      <div class="flex min-h-0 min-w-0 flex-col bg-background">
        <div class="h-7 shrink-0 truncate border-b px-2 py-1 text-xs font-medium">
          <span class="right">●</span> {{ t("merge.rightSide") }} · {{ tab.theirsLabel }}
        </div>
        <MergeTextPane
          :key="tab.id + ':theirs'"
          ref="right"
          :owner-id="tab.id"
          :state="rightState"
          :label="tab.theirsLabel"
          :extensions="rightDecorations"
        />
      </div>
    </div>
  </div>
  <div v-else class="flex h-full items-center justify-center text-sm text-muted-foreground">
    {{ t("merge.noEditor") }}
  </div>
</template>

<style scoped>
.left {
  color: #3786dc;
}
.right {
  color: #b574db;
}
.accept {
  color: var(--color-success);
}
.manual {
  color: var(--color-info);
}
.ignore {
  color: var(--color-muted-foreground);
}
.bridge {
  fill: currentColor;
  fill-opacity: 0.2;
  stroke: currentColor;
  stroke-opacity: 0.65;
}
.accept,
.ignore,
.manual {
  stroke-dasharray: 3 2;
  fill-opacity: 0.09;
}
</style>
