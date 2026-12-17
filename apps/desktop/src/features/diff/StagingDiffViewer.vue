<script setup lang="ts">
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, RefreshCw } from "@lucide/vue";
import { computed, onScopeDispose, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useDiffStore } from "@/stores/diffStore";
import { stagingLineParts, stagingModel, type StagingAnchor } from "./stagingRows";
import { getBackend } from "@/lib/backend";
import type { StagingBlockAction } from "@/lib/backend/bindings";
import { useChangesStore } from "@/stores/changesStore";
import { useFileViewerStore } from "@/stores/fileViewerStore";
import { beginWorktreeRestore } from "@/stores/worktreeRestoreEditors";
import { useRepositoryAction } from "@/composables/useRepositoryAction";
import { useLayoutStore } from "@/stores/layoutStore";
import { confirmDialog } from "@/composables/useConfirm";
import { formatErrorMessage } from "@/lib/errors";

const props = defineProps<{ tabId: string }>();
const { t } = useI18n();
const store = useDiffStore();
const changesStore = useChangesStore();
const files = useFileViewerStore();
const layout = useLayoutStore();
const capture = useRepositoryAction();
const busy = ref(false);
const actionError = ref("");
const tab = computed(() => store.tabs.find((item) => item.id === props.tabId));
const result = computed(() => tab.value?.staging?.result);
const unavailable = computed(() => {
  const value = result.value;
  if (!value) return "";
  if (value.headToIndex.binary || value.indexToLocal.binary) return t("diff.stagingBinary");
  if (value.headToIndex.tooLarge || value.indexToLocal.tooLarge) return t("diff.tooLarge");
  return "";
});
const model = computed(() => result.value && !unavailable.value ? stagingModel(result.value) : null);
const rows = computed(() => model.value?.rows ?? []);
const actionLabels: Record<StagingBlockAction, string> = { stage: "diff.stageHunk", unstage: "diff.unstageHunk", revert: "diff.restoreBlock" };
type Control = { action: StagingBlockAction; anchor: StagingAnchor; side: number };
const byRow = computed(() => {
  const value = result.value, source = tab.value;
  const actionRows = new Map<number, Control[]>();
  // Like OpenIDEA, transfers require an existing regular staged version. A
  // renamed or absent side is still visible; it is not a write target here.
  if (!value || !source?.staging || !changesStore.stagingMode || source.staging.headPath || source.staging.indexPath
      || value.headToIndex.rightText === null) return actionRows;
  const add = (anchor: StagingAnchor, action: StagingBlockAction, side: number) => {
    const controls = actionRows.get(anchor.row) ?? [];
    controls.push({ anchor, action, side });
    actionRows.set(anchor.row, controls);
  };
  for (const anchor of model.value?.anchors ?? []) {
    if (anchor.pair === "head" && value.headToIndex.leftText !== null) add(anchor, "unstage", 0);
    if (anchor.pair === "local" && value.indexToLocal.rightText !== null) {
      add(anchor, "revert", 1);
      add(anchor, "stage", 2);
    }
  }
  return actionRows;
});
const controlsDisabled = computed(() => busy.value || !!tab.value?.loading || !!tab.value?.error || !!actionError.value);
async function refresh() {
  if (busy.value) return;
  actionError.value = "";
  await store.reloadTab(props.tabId);
}
async function applyBlock(control: Control) {
  const source = tab.value, displayed = result.value;
  if (!source || !displayed || controlsDisabled.value) return;
  const owner = capture();
  const path = owner.path;
  if (!path || !owner.current()) return;
  const current = () => owner.current() && tab.value?.id === source.id && store.activeId === source.id && layout.activeEditorKind === "diff";
  const pair = control.anchor.pair === "head" ? displayed.headToIndex : displayed.indexToLocal;
  if (pair.leftText === null || pair.rightText === null) return;
  const action = control.action;
  busy.value = true;
  let applied = false;
  try {
    if (action === "revert" && !await confirmDialog({ title: t("diff.revertHunk"),
      message: t("diff.revertHunkConfirm", { path: source.path, block: control.anchor.block + 1 }),
      destructive: true })) return;
    if (!current()) return;
    if (result.value !== displayed || tab.value?.loading) {
      actionError.value = t("diff.hunkPreviewChanged");
      return;
    }
    const editors = files.tabs.filter(item => item.source === "index" && item.path === source.path);
    const lock = action === "revert" ? beginWorktreeRestore(path, [source.path]) : undefined;
    try {
      if (!lock && editors.some(item => item.dirty || item.saving || item.loading)) throw new Error(t("diff.stagingDraft"));
      await getBackend().stagingBlock({ path, filePath: source.path, action, block: control.anchor.block,
        leftText: pair.leftText, rightText: pair.rightText });
      applied = true;
      if (lock) await lock.refresh(source.path);
      if (!owner.current()) return;
      if (!lock) await Promise.all(editors.map(item => files.reloadStaged(item.id)));
      await Promise.all([changesStore.refresh(true), store.reloadTab(source.id)]);
      const error = changesStore.error || store.tabs.find(item => item.id === source.id)?.error;
      if (error) throw new Error(error);
    } finally {
      lock?.release();
    }
  } catch (error) {
    if (current()) actionError.value = `${t(applied ? "diff.hunkRefreshFailed" : "diff.hunkFailed")}: ${formatErrorMessage(error)}`;
  } finally {
    busy.value = false;
  }
}
const labels = computed(() => ["HEAD", t("diff.stagingIndex"), t("diff.stagingLocal")]);
const paths = computed(() => [tab.value?.staging?.headPath, tab.value?.staging?.indexPath, tab.value?.path]);
const absent = computed(() => result.value && !unavailable.value ? [result.value.headToIndex.leftText,
  result.value.headToIndex.rightText, result.value.indexToLocal.rightText].map(text => text === null) : []);
const changes = computed(() => rows.value.flatMap((row, i) => row.some(cell => cell?.added || cell?.removed) ? [i] : []));
const changeBlocks = computed(() => [...new Set(model.value?.anchors.map(anchor => anchor.row))]);
const selected = ref(-1);
const pendingFile = ref<1 | -1 | 0>(0);
const chain = computed(() => tab.value?.staging?.chain ?? []);
const filePosition = computed(() => chain.value.findIndex(file => file.path === tab.value?.path));
function canMoveFile(direction: 1 | -1) {
  return filePosition.value >= 0 && !!chain.value[filePosition.value + direction];
}
async function moveFile(direction: 1 | -1) {
  if (busy.value || tab.value?.loading || !canMoveFile(direction)) return;
  pendingFile.value = 0;
  await store.moveStagingFile(props.tabId, direction);
}
const viewport = ref<HTMLElement>();
const scroll = ref(0);
const height = ref(320);
const rowHeight = 21;
let observer: ResizeObserver | undefined;
watch(viewport, (node) => {
  observer?.disconnect();
  if (!node) return;
  height.value = node.clientHeight || 320;
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(() => { height.value = node.clientHeight; });
    observer.observe(node);
  }
});
onScopeDispose(() => observer?.disconnect());
watch(() => tab.value?.path, () => {
  actionError.value = "";
  selected.value = -1;
  pendingFile.value = 0;
  scroll.value = 0;
  if (viewport.value) viewport.value.scrollTop = 0;
});
watch(result, (value, previous) => {
  selected.value = -1;
  pendingFile.value = 0;
  if (!value || previous || !tab.value?.staging?.reveal) return;
  const row = tab.value.staging.reveal === "first" ? changeBlocks.value[0] : changeBlocks.value.at(-1);
  if (row !== undefined) revealRow(row);
}, { flush: "post" });
const start = computed(() => Math.max(0, Math.min(rows.value.length, Math.floor(scroll.value / rowHeight)) - 12));
const visible = computed(() => rows.value.slice(start.value, start.value + Math.ceil(height.value / rowHeight) + 28));
function revealRow(row: number) {
  const element = viewport.value;
  if (!element) return;
  selected.value = row;
  element.scrollTop = Math.max(0, row * rowHeight - Math.round(height.value / 3));
  scroll.value = element.scrollTop;
}
function jump(direction: 1 | -1) {
  const list = changeBlocks.value;
  if (busy.value || tab.value?.loading) return;
  const index = selected.value < 0 ? (direction > 0 ? 0 : list.length - 1) : list.indexOf(selected.value) + direction;
  const row = list[index];
  if (row !== undefined) {
    pendingFile.value = 0;
    revealRow(row);
  } else if (canMoveFile(direction)) {
    if (pendingFile.value === direction) void moveFile(direction);
    else pendingFile.value = direction;
  } else {
    pendingFile.value = 0;
  }
}
</script>

<template>
  <section v-if="tab" class="flex h-full min-h-0 flex-col bg-background text-xs" :aria-label="t('diff.showThreeSide')" data-staging-diff>
    <div class="flex min-h-8 shrink-0 items-center gap-1 border-b px-2">
      <button type="button" class="staging-button" :title="t('diff.stagingPrevious')" :aria-label="t('diff.stagingPrevious')" :disabled="busy || tab.loading || (!changeBlocks.length && !canMoveFile(-1))" @click="jump(-1)"><ArrowUp class="size-4" /></button>
      <button type="button" class="staging-button" :title="t('diff.stagingNext')" :aria-label="t('diff.stagingNext')" :disabled="busy || tab.loading || (!changeBlocks.length && !canMoveFile(1))" @click="jump(1)"><ArrowDown class="size-4" /></button>
      <template v-if="chain.length">
        <button type="button" class="staging-button" :title="t('diff.stagingPreviousFile')" :aria-label="t('diff.stagingPreviousFile')" :disabled="busy || tab.loading || !canMoveFile(-1)" @click="moveFile(-1)"><ArrowLeft class="size-4" /></button>
        <button type="button" class="staging-button" :title="t('diff.stagingNextFile')" :aria-label="t('diff.stagingNextFile')" :disabled="busy || tab.loading || !canMoveFile(1)" @click="moveFile(1)"><ArrowRight class="size-4" /></button>
      </template>
      <button type="button" class="staging-button" :title="t('diff.stagingRefresh')" :aria-label="t('diff.stagingRefresh')" :disabled="tab.loading || busy" @click="refresh"><RefreshCw class="size-4" /></button>
      <span class="truncate px-1 text-muted-foreground" role="status">{{ tab.loading ? t('diff.loading') : pendingFile ? t(pendingFile === 1 ? 'diff.stagingContinueNext' : 'diff.stagingContinuePrevious') : unavailable || (changes.length ? t('diff.stagingCount', { count: changes.length }) : t('diff.noDifferences')) }}</span>
    </div>
    <div class="staging-columns shrink-0 border-b bg-sidebar">
      <div v-for="(label, i) in labels" :key="label" class="min-w-0 overflow-hidden border-r px-2 py-1.5 last:border-r-0">
        <div class="truncate font-semibold">{{ label }}</div>
        <div class="truncate text-muted-foreground" :title="paths[i] ?? tab.path">{{ absent[i] ? t('diff.stagingAbsent') : paths[i] ?? tab.path }}</div>
      </div>
    </div>
    <p v-if="actionError" class="px-3 py-2 text-destructive" role="alert">{{ actionError }}</p>
    <p v-if="tab.error" class="px-3 py-2 text-destructive" role="alert">{{ tab.error }}</p>
    <div v-if="rows.length" ref="viewport" class="min-h-0 flex-1 overflow-auto" tabindex="0" @scroll="scroll = ($event.currentTarget as HTMLElement).scrollTop">
      <div :style="{ height: `${start * rowHeight}px` }" aria-hidden="true" />
      <div v-for="(row, j) in visible" :key="start + j" class="staging-columns staging-row" :class="{ 'staging-selected': start + j === selected }">
        <div v-for="(cell, i) in row" :key="i" class="staging-cell" :class="{ 'staging-added': cell?.added, 'staging-removed': cell?.removed, 'staging-gap': !cell }">
          <span class="staging-line" aria-hidden="true">{{ cell?.number }}</span>
          <code v-if="cell" :title="cell.text"><template v-for="(part, k) in stagingLineParts(cell)" :key="k"><mark v-if="part.marked">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></code>
          <template v-for="control in byRow.get(start + j)" :key="control.action">
            <button v-if="control.side === i" type="button" class="staging-transfer" :data-staging-action="control.action"
              :title="t(actionLabels[control.action])" :aria-label="t(actionLabels[control.action])" :disabled="controlsDisabled"
              @click="applyBlock(control)">
              <ArrowLeft v-if="control.action === 'stage'" class="size-3.5" />
              <ArrowRight v-else class="size-3.5" />
            </button>
          </template>
        </div>
      </div>
      <div :style="{ height: `${(rows.length - start - visible.length) * rowHeight}px` }" aria-hidden="true" />
    </div>
  </section>
</template>

<style scoped>
.staging-columns { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.staging-row { height: 21px; }
.staging-cell { display: flex; min-width: 0; overflow: hidden; border-inline-end: 1px solid rgb(var(--border)); }
.staging-line { flex: 0 0 3.5ch; margin-inline-end: 0.5rem; color: rgb(var(--muted-foreground)); text-align: end; font-variant-numeric: tabular-nums; user-select: none; }
.staging-cell code { flex: 1; overflow: hidden; white-space: pre; text-overflow: ellipsis; tab-size: 4; }
.staging-cell:last-child { border-inline-end: 0; }
.staging-gap { background: repeating-linear-gradient(-45deg, transparent 0 4px, rgb(var(--muted-foreground) / 0.10) 4px 5px); }
.staging-added { background: rgb(var(--diff-insert-bg)); }
.staging-removed { background: rgb(var(--diff-delete-bg)); }
.staging-added.staging-removed { background: rgb(var(--diff-modify-bg)); }
.staging-cell mark { border-radius: 2px; color: inherit; background: rgb(var(--diff-word-insert)); }
.staging-removed mark { background: rgb(var(--diff-word-delete)); }
.staging-added.staging-removed mark { background: rgb(var(--diff-word-insert)); }
.staging-selected { outline: 1px solid rgb(var(--ring)); outline-offset: -1px; }
.staging-button { padding: 3px; border-radius: 4px; }
.staging-button:hover:not(:disabled) { background: rgb(var(--hover-surface)); }
.staging-button:disabled { opacity: .45; }
.staging-transfer { flex: 0 0 21px; display: grid; place-items: center; color: rgb(var(--gutter-modified)); border-radius: 3px; margin-inline-start: auto; }
.staging-transfer[data-staging-action="stage"] { color: rgb(var(--gutter-added)); }
.staging-transfer[data-staging-action="revert"] { color: rgb(var(--gutter-deleted)); }
.staging-transfer:hover:not(:disabled), .staging-transfer:focus-visible { background: rgb(var(--hover-surface)); outline: 1px solid currentColor; outline-offset: -1px; }
.staging-transfer:disabled { opacity: .45; }
</style>
