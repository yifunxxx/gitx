<script setup lang="ts">
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, RefreshCw, Save } from "@lucide/vue";
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useDiffStore } from "@/stores/diffStore";
import { stagingModel, type StagingAnchor } from "./stagingRows";
import { getBackend } from "@/lib/backend";
import type { StagingBlockAction } from "@/lib/backend/bindings";
import { useChangesStore } from "@/stores/changesStore";
import { useFileViewerStore } from "@/stores/fileViewerStore";
import { beginWorktreeRestore } from "@/stores/worktreeRestoreEditors";
import { useRepositoryAction } from "@/composables/useRepositoryAction";
import { useLayoutStore } from "@/stores/layoutStore";
import { confirmDialog } from "@/composables/useConfirm";
import { formatErrorMessage } from "@/lib/errors";
import type { SourceSnapshot } from "@/components/common/preservedText";
import StagingTextPane from "./StagingTextPane.vue";
import { stagingDraft } from "./stagingDraft";
import type { StagingDiffResult } from "@/lib/backend/bindings";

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
type Attachment = NonNullable<Awaited<ReturnType<typeof files.attachComparison>>>;
const indexDocument = shallowRef<Attachment>();
const localDocument = shallowRef<Attachment>();
const paneSides = [0, 1, 2] as const;
type Pane = typeof paneSides[number];
const focusedPane = ref<Pane>(1);
const panes = new Map<Pane, InstanceType<typeof StagingTextPane>>();
const showEditors = computed(() => !!result.value && !unavailable.value);
const attachIndex = computed(() => showEditors.value && changesStore.stagingMode && !tab.value?.staging?.indexPath && result.value?.headToIndex.rightText != null);
const attachLocal = computed(() => showEditors.value && result.value?.indexToLocal.rightText != null);
function attachDocument(target: typeof indexDocument, eligible: typeof attachIndex, index: boolean) {
  watch([() => tab.value?.path, eligible] as const, ([path, enable], _, cleanup) => {
    target.value = undefined;
    if (!path || !enable) return;
    let active = true;
    let attached: Attachment | undefined;
    cleanup(() => { active = false; attached?.release(); });
    const request = () => void files.attachComparison(path, index).then(value => {
      attached = value;
      if (active) target.value = value;
      else value?.release();
    });
    if (files.fileMutationPending) {
      const stop = watch(() => files.fileMutationPending, pending => {
        if (!pending) { stop(); if (active) request(); }
      }, { once: true });
      cleanup(stop);
    } else request();
  }, { immediate: true });
}
attachDocument(indexDocument, attachIndex, true);
attachDocument(localDocument, attachLocal, false);
function documentFor(side: Pane) {
  const file = (side === 1 ? indexDocument.value : side === 2 ? localDocument.value : undefined)?.tab;
  return file && file.path === tab.value?.path && files.tabs.includes(file) ? file : undefined;
}
const texts = computed(() => paneSides.map(side => {
  const value = result.value;
  const file = documentFor(side);
  const current = side === 0 ? value?.headToIndex.leftText : side === 1 ? value?.headToIndex.rightText : value?.indexToLocal.rightText;
  return file?.dirty && !file.loading && !file.loadError ? file.text : current ?? null;
}));
watch(result, (value) => {
  if (!value) return;
  for (const side of [1, 2] as const) {
    const file = documentFor(side);
    const expected = side === 1 ? value.headToIndex.rightText : value.indexToLocal.rightText;
    if (file && expected !== file.baseline && !file.dirty) void files.reloadComparison(file.id);
  }
});
const hasDraft = computed(() => !!(documentFor(1)?.dirty || documentFor(2)?.dirty));
const draftResult = shallowRef<StagingDiffResult>();
watch(() => [result.value, texts.value] as const, ([base, [, index, local]], _, cleanup) => {
  draftResult.value = undefined;
  if (!base || index === undefined || local === undefined || (base.headToIndex.rightText === index && base.indexToLocal.rightText === local)) return;
  const wait = setTimeout(() => { draftResult.value = stagingDraft(base, index, local); }, 85);
  cleanup(() => clearTimeout(wait));
}, { immediate: true });
const model = computed(() => result.value && !unavailable.value ? stagingModel(draftResult.value ?? result.value) : null);
function editable(side: Pane) {
  const document = documentFor(side);
  return !!document?.editable && !document.loading && !document.loadError && !document.restorePending && !document.fileOperationPending && !files.fileMutationPending && !busy.value && (document.dirty || document.baseline === texts.value[side]);
}
function edit(side: Pane, source: SourceSnapshot) {
  const document = documentFor(side);
  if (document && editable(side)) files.setEditorDocument(document.id, source);
}
function bindPane(side: Pane, value: unknown) {
  if (value) panes.set(side, value as InstanceType<typeof StagingTextPane>);
  else panes.delete(side);
}
function syncScroll(side: Pane, top: number) {
  for (const [index, pane] of panes) if (index !== side) pane.scrollTo(top);
}
async function savePane(side: Pane) {
  const document = documentFor(side);
  if (!document?.dirty || document.saving || busy.value) return;
  const id = tab.value?.id, path = document.path;
  busy.value = true;
  actionError.value = "";
  try {
    if (await files.save(document.id) && id && tab.value?.path === path) await store.reloadTab(id);
  } finally { busy.value = false; }
}
const rows = computed(() => model.value?.rows ?? []);
const actionLabels: Record<StagingBlockAction, string> = { stage: "diff.stageHunk", unstage: "diff.unstageHunk", revert: "diff.restoreBlock" };
type Control = { action: StagingBlockAction; anchor: StagingAnchor; side: number };
const byRow = computed(() => {
  const value = result.value, source = tab.value;
  const actionRows = new Map<number, Control[]>();
  // Like OpenIDEA, transfers require an existing regular staged version. A
  // renamed or absent side is still visible; it is not a write target here.
  if (hasDraft.value || !value || !source?.staging || !changesStore.stagingMode || source.staging.headPath || source.staging.indexPath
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
const controlsDisabled = computed(() => hasDraft.value || busy.value || !!tab.value?.loading || !!tab.value?.error || !!actionError.value);
const paneButtons = computed(() => paneSides.map(side => {
  const buttons = new Map<number, { label: string; action: string; disabled: boolean; run: () => void }[]>();
  for (const [row, controls] of byRow.value) {
    const here = controls.filter(control => control.side === side).map(control => ({
      label: t(actionLabels[control.action]), action: control.action, disabled: controlsDisabled.value,
      run: () => { void applyBlock(control); },
    }));
    if (here.length) buttons.set(row, here);
  }
  return buttons;
}));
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
  for (const pane of panes.values()) pane.scrollTo(0);
});
watch(result, (value, previous) => {
  selected.value = -1;
  pendingFile.value = 0;
  if (!value || previous || !tab.value?.staging?.reveal) return;
  const row = tab.value.staging.reveal === "first" ? changeBlocks.value[0] : changeBlocks.value.at(-1);
  if (row !== undefined) revealRow(row);
}, { flush: "post" });
function revealRow(row: number) {
  selected.value = row;
  const top = Math.max(0, row * rowHeight - Math.round(height.value / 3));
  for (const pane of panes.values()) pane.scrollTo(top);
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
      <button v-if="hasDraft" type="button" class="staging-button" :title="t('diff.saveStagingPane')" :aria-label="t('diff.saveStagingPane')" :disabled="busy || !documentFor(focusedPane)?.dirty" @click="savePane(focusedPane)"><Save class="size-4" /></button>
      <span class="truncate px-1 text-muted-foreground" role="status">{{ tab.loading ? t('diff.loading') : pendingFile ? t(pendingFile === 1 ? 'diff.stagingContinueNext' : 'diff.stagingContinuePrevious') : unavailable || (changes.length ? t('diff.stagingCount', { count: changes.length }) : t('diff.noDifferences')) }}</span>
    </div>
    <div class="staging-columns shrink-0 border-b bg-sidebar">
      <div v-for="(label, i) in labels" :key="label" class="min-w-0 overflow-hidden border-r px-2 py-1.5 last:border-r-0">
        <div class="flex items-center gap-1 truncate font-semibold">{{ label }}<span v-if="documentFor(paneSides[i]!)?.dirty" class="text-muted-foreground" :title="t('diff.stagingUnsaved')">●</span></div>
        <div class="truncate text-muted-foreground" :title="paths[i] ?? tab.path">{{ absent[i] ? t('diff.stagingAbsent') : paths[i] ?? tab.path }}</div>
      </div>
    </div>
    <p v-if="actionError" class="px-3 py-2 text-destructive" role="alert">{{ actionError }}</p>
    <p v-if="tab.error" class="px-3 py-2 text-destructive" role="alert">{{ tab.error }}</p>
    <p v-if="documentFor(1)?.stagedSaveError" class="px-3 py-2 text-destructive" role="alert">{{ documentFor(1)?.stagedSaveError }}</p>
    <div v-if="showEditors" ref="viewport" class="staging-columns min-h-0 flex-1 overflow-hidden">
      <StagingTextPane v-for="side in paneSides" :key="side" :ref="value => bindPane(side, value)"
        class="border-r last:border-r-0" :side="side" :title="labels[side]!" :path="paths[side] ?? tab.path"
        :text="texts[side] ?? null" :rows="rows" :selected="selected" :editable="editable(side)"
        :buttons="paneButtons[side]!" @focus="focusedPane = side" @edit="source => edit(side, source)"
        @save="savePane(side)" @scroll="top => syncScroll(side, top)" />
    </div>

  </section>
</template>

<style scoped>
.staging-columns { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.staging-button { padding: 3px; border-radius: 4px; }
.staging-button:hover:not(:disabled) { background: rgb(var(--hover-surface)); }
.staging-button:disabled { opacity: .45; }
</style>
