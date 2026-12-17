<script setup lang="ts">
import { ArrowDown, ArrowUp, RefreshCw } from "@lucide/vue";
import { computed, onScopeDispose, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useDiffStore } from "@/stores/diffStore";
import { stagingLineParts, stagingRows } from "./stagingRows";

const props = defineProps<{ tabId: string }>();
const { t } = useI18n();
const store = useDiffStore();
const tab = computed(() => store.tabs.find((item) => item.id === props.tabId));
const result = computed(() => tab.value?.staging?.result);
const unavailable = computed(() => {
  const value = result.value;
  if (!value) return "";
  if (value.headToIndex.binary || value.indexToLocal.binary) return t("diff.stagingBinary");
  if (value.headToIndex.tooLarge || value.indexToLocal.tooLarge) return t("diff.tooLarge");
  return "";
});
const rows = computed(() => result.value && !unavailable.value ? stagingRows(result.value) : []);
const labels = computed(() => ["HEAD", t("diff.stagingIndex"), t("diff.stagingLocal")]);
const paths = computed(() => [tab.value?.staging?.headPath, tab.value?.staging?.indexPath, tab.value?.path]);
const absent = computed(() => result.value && !unavailable.value ? [result.value.headToIndex.leftText,
  result.value.headToIndex.rightText, result.value.indexToLocal.rightText].map(text => text === null) : []);
const changes = computed(() => rows.value.flatMap((row, i) => row.some(cell => cell?.added || cell?.removed) ? [i] : []));
const changeBlocks = computed(() => changes.value.filter((index, i, all) => i === 0 || index > all[i - 1]! + 1));
const selected = ref(-1);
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
watch(result, () => { selected.value = -1; });
const start = computed(() => Math.max(0, Math.min(rows.value.length, Math.floor(scroll.value / rowHeight)) - 12));
const visible = computed(() => rows.value.slice(start.value, start.value + Math.ceil(height.value / rowHeight) + 28));
function jump(direction: number) {
  const list = changeBlocks.value;
  const element = viewport.value;
  if (!list.length || !element) return;
  const current = selected.value >= 0 ? selected.value : Math.floor(element.scrollTop / rowHeight) - 1;
  const index = direction > 0 ? list.find(row => row > current) ?? list[0]! : list.filter(row => row < current).at(-1) ?? list.at(-1)!;
  selected.value = index;
  element.scrollTop = Math.max(0, index * rowHeight - Math.round(height.value / 3));
  scroll.value = element.scrollTop;
}
</script>

<template>
  <section v-if="tab" class="flex h-full min-h-0 flex-col bg-background text-xs" :aria-label="t('diff.showThreeSide')" data-staging-diff>
    <div class="flex min-h-8 shrink-0 items-center gap-1 border-b px-2">
      <button type="button" class="staging-button" :title="t('diff.stagingPrevious')" :aria-label="t('diff.stagingPrevious')" :disabled="!changeBlocks.length" @click="jump(-1)"><ArrowUp class="size-4" /></button>
      <button type="button" class="staging-button" :title="t('diff.stagingNext')" :aria-label="t('diff.stagingNext')" :disabled="!changeBlocks.length" @click="jump(1)"><ArrowDown class="size-4" /></button>
      <button type="button" class="staging-button" :title="t('diff.stagingRefresh')" :aria-label="t('diff.stagingRefresh')" :disabled="tab.loading" @click="store.reloadTab(tabId)"><RefreshCw class="size-4" /></button>
      <span class="truncate px-1 text-muted-foreground" role="status">{{ tab.loading ? t('diff.loading') : unavailable || (changes.length ? t('diff.stagingCount', { count: changes.length }) : t('diff.noDifferences')) }}</span>
    </div>
    <div class="staging-columns shrink-0 border-b bg-sidebar">
      <div v-for="(label, i) in labels" :key="label" class="min-w-0 overflow-hidden border-r px-2 py-1.5 last:border-r-0">
        <div class="truncate font-semibold">{{ label }}</div>
        <div class="truncate text-muted-foreground" :title="paths[i] ?? tab.path">{{ absent[i] ? t('diff.stagingAbsent') : paths[i] ?? tab.path }}</div>
      </div>
    </div>
    <p v-if="tab.error" class="px-3 py-2 text-destructive" role="alert">{{ tab.error }}</p>
    <div v-if="rows.length" ref="viewport" class="min-h-0 flex-1 overflow-auto" tabindex="0" @scroll="scroll = ($event.currentTarget as HTMLElement).scrollTop">
      <div :style="{ height: `${start * rowHeight}px` }" aria-hidden="true" />
      <div v-for="(row, j) in visible" :key="start + j" class="staging-columns staging-row" :class="{ 'staging-selected': start + j === selected }">
        <div v-for="(cell, i) in row" :key="i" class="staging-cell" :class="{ 'staging-added': cell?.added, 'staging-removed': cell?.removed, 'staging-gap': !cell }">
          <span class="staging-line" aria-hidden="true">{{ cell?.number }}</span>
          <code v-if="cell" :title="cell.text"><template v-for="(part, k) in stagingLineParts(cell)" :key="k"><mark v-if="part.marked">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></code>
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
</style>
