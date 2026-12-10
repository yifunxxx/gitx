<script setup lang="ts">
import { formatCommitTime as formatTime } from "@/lib/commitTime";
import { computed, ref, useId } from "vue";
import { useI18n } from "vue-i18n";
import { Pane, Splitpanes } from "splitpanes";
import { historyRevisionIndex, useHistoryStore } from "@/stores/historyStore";
import { Button } from "@/components/ui/button";
import CodeMirrorDiff from "@/features/diff/CodeMirrorDiff.vue";
import VirtualList from "@/components/common/VirtualList.vue";
import EmptyState from "@/components/common/EmptyState.vue";

const props = defineProps<{ tabId: string }>();
const history = useHistoryStore();
const { t } = useI18n();

const tab = computed(() => history.tabs.find((t) => t.id === props.tabId));
const ROW_HEIGHT = 52;
const list = ref<{
  el: HTMLElement | null;
  isIndexVisible(index: number): boolean;
  scrollToIndex(index: number): void;
} | null>(null);
const listId = useId();
const optionId = (sha: string) => `${listId}-revision-${encodeURIComponent(sha)}`;
const selectedIndex = computed(
  () => (tab.value ? historyRevisionIndex(tab.value, tab.value.selectedSha) : -1),
);
const activeDescendant = computed(() => {
  const index = selectedIndex.value;
  // Wheel scrolling may unmount the selected option. Keep DOM focus on the
  // scrollport, but never point assistive technology at a missing element.
  return index >= 0 && list.value?.isIndexVisible(index)
    ? optionId(tab.value!.commits[index]!.sha)
    : undefined;
});

function onListFocus(event: FocusEvent) {
  const port = list.value?.el;
  if (
    event.target === port &&
    // Moving from a row or the pagination footer is internal navigation;
    // preserve the reading position even when selection is scrolled away.
    !(event.relatedTarget instanceof Node && port?.parentElement?.contains(event.relatedTarget)) &&
    selectedIndex.value >= 0
  )
    list.value?.scrollToIndex(selectedIndex.value);
}

function onRevisionClick(event: MouseEvent, sha: string, index: number) {
  const current = tab.value;
  const port = list.value?.el;
  // Detached rows can still dispatch queued events after refresh or tab changes.
  if (
    !current ||
    !port ||
    !(event.currentTarget instanceof Node) ||
    !port.contains(event.currentTarget)
  )
    return;
  const target = historyRevisionIndex(current, sha, index);
  if (target < 0) return;
  void history.select(current, sha, target);
  port.focus({ preventScroll: true });
}

const revisionPanel = ref<HTMLElement | null>(null);

function reloadHistory(event: MouseEvent) {
  const current = tab.value;
  if (!current || current.loading) return;
  if (document.activeElement === event.currentTarget) {
    revisionPanel.value?.focus({ preventScroll: true });
  }
  void history.load(current, true);
}

const diffPreview = ref<HTMLElement | null>(null);

function retryDiff(event: MouseEvent) {
  const current = tab.value;
  if (!current?.selectedSha || current.diffLoading) return;
  if (document.activeElement === event.currentTarget) diffPreview.value?.focus({ preventScroll: true });
  void history.select(current, current.selectedSha);
}

function onLoadMore() {
  const current = tab.value;
  const port = list.value?.el;
  if (!current || !port || current.loading || !current.truncated) return;
  // The footer becomes disabled while reading and disappears at EOF. Transfer
  // focus now so neither change strands keyboard users on the document body.
  // Never reclaim focus when the asynchronous page read finishes.
  port.focus({ preventScroll: true });
  void history.load(current, false);
}

function onListKeydown(event: KeyboardEvent) {
  const current = tab.value;
  const port = list.value?.el;
  if (
    !current?.commits.length ||
    !port ||
    event.target !== port ||
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.altKey ||
    event.shiftKey
  )
    return;
  // Own modified boundary navigation too. The browser's default Ctrl+End/Home
  // scroll can continue after the next arrow key and hide its selected row.
  if ((event.ctrlKey || event.metaKey) && event.key !== "Home" && event.key !== "End") return;
  const index = selectedIndex.value;
  const page = Math.max(1, Math.floor(port.clientHeight / ROW_HEIGHT));
  let target: number;
  switch (event.key) {
    case "ArrowDown":
      target = index < 0 ? 0 : index + 1;
      break;
    case "ArrowUp":
      target = index < 0 ? 0 : index - 1;
      break;
    case "PageDown":
      target = index < 0 ? 0 : index + page;
      break;
    case "PageUp":
      target = index < 0 ? 0 : index - page;
      break;
    case "Home":
      target = 0;
      break;
    case "End":
      target = current.commits.length - 1;
      break;
    case "Enter":
    case " ":
      event.preventDefault();
      if (event.repeat) return;
      target = Math.max(0, index);
      break;
    default:
      return;
  }
  event.preventDefault();
  event.stopPropagation();
  target = Math.max(0, Math.min(current.commits.length - 1, target));
  // Selection/loading update synchronously; slow reads must not delay navigation.
  void history.select(current, current.commits[target]!.sha, target);
  list.value?.scrollToIndex(target);
}
</script>

<template>
  <div v-if="tab" class="flex h-full min-h-0 flex-col">
    <div
      class="flex min-h-8 shrink-0 flex-wrap items-center gap-2 border-b bg-dbx-chrome px-2 py-1 text-xs"
    >
      <span class="max-w-64 truncate font-medium" :title="tab.filePath">{{ tab.filePath }}</span>
      <div class="flex-1" />
      <label class="flex items-center gap-1 text-[11px]">
        <input
          type="checkbox"
          :checked="tab.allBranches"
          @change="history.toggleAllBranches(tab.id)"
        />
        {{ t("history.allBranches") }}
      </label>
      <Button size="xs" variant="ghost" :disabled="tab.loading" @click="reloadHistory">{{
        t("history.refresh")
      }}</Button>
      <Button
        size="xs"
        variant="outline"
        :disabled="!tab.selectedSha"
        @click="history.compareLocal(tab)"
        >{{ t("history.compareWithLocal") }}</Button
      >
    </div>
    <Splitpanes class="min-h-0 flex-1">
      <Pane :size="40" min-size="24">
        <div
          ref="revisionPanel"
          role="region"
          tabindex="-1"
          :aria-label="t('history.revisionList', { file: tab.filePath })"
          :aria-busy="tab.loading"
          class="h-full min-h-0 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <EmptyState
            v-if="!tab.commits.length"
            :title="
              tab.loading
                ? t('common.loading')
                : tab.error
                  ? t('history.loadFailed')
                  : t('history.empty')
            "
            :description="tab.error ?? undefined"
          >
            <Button v-if="tab.error" size="xs" @click="reloadHistory">{{
              t("history.retry")
            }}</Button>
          </EmptyState>
          <VirtualList
            v-else
            ref="list"
            :key="tab.allBranches ? 'all' : 'branch'"
            class="history-list h-full text-[12px]"
            :items="tab.commits"
            :item-height="ROW_HEIGHT"
            :get-key="(c) => c.sha"
            :scroll-tabindex="0"
            scroll-role="listbox"
            :scroll-label="t('history.revisionList', { file: tab.filePath })"
            :scroll-active-descendant="activeDescendant"
            preserve-scroll-anchor
            @keydown="onListKeydown"
            @focusin="onListFocus"
          >
            <template #default="{ item: c, index }">
              <button
                :id="optionId(c.sha)"
                type="button"
                role="option"
                tabindex="-1"
                class="flex h-full w-full min-w-0 flex-col justify-center gap-0.5 border-b px-2 text-left"
                :class="tab.selectedSha === c.sha ? 'bg-accent' : 'hover:bg-accent/40'"
                :aria-selected="tab.selectedSha === c.sha"
                :aria-posinset="index + 1"
                :aria-setsize="tab.commits.length"
                @click="onRevisionClick($event, c.sha, index)"
              >
                <span class="truncate font-medium">{{ c.subject }}</span>
                <span
                  class="max-w-full truncate text-[11px] text-muted-foreground"
                  :title="`${c.author} · ${formatTime(c.authorTime)} · ${c.pathAtCommit}`"
                >
                  {{ c.shortSha }} · {{ c.author }} · {{ formatTime(c.authorTime) }}
                  <template v-if="c.pathAtCommit !== tab.filePath"> · {{ c.pathAtCommit }} </template>
                </span>
              </button>
            </template>
            <template #footer>
              <div v-if="tab.error" role="alert" class="p-2 text-xs text-destructive">
                {{ tab.error }}
              </div>
              <button
                v-if="tab.truncated"
                type="button"
                class="w-full py-2 text-xs text-muted-foreground disabled:opacity-50"
                :disabled="tab.loading"
                @click="onLoadMore"
              >
                {{
                  tab.loading
                    ? t("common.loading")
                    : tab.error
                      ? t("history.retry")
                      : t("log.loadMore")
                }}
              </button>
            </template>
          </VirtualList>
        </div>
      </Pane>
      <Pane :size="60">
        <div
          ref="diffPreview"
          role="region"
          tabindex="-1"
          :aria-label="t('history.revisionDiff', { file: tab.filePath })"
          :aria-busy="tab.diffLoading"
          class="h-full min-h-0 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <EmptyState v-if="tab.diffLoading" :title="t('common.loading')" />
          <EmptyState
            v-else-if="tab.diffError"
            :title="t('history.diffFailed')"
            :description="tab.diffError"
          >
            <Button size="xs" @click="retryDiff">{{
              t("history.retry")
            }}</Button>
          </EmptyState>
          <div v-else-if="tab.diff" class="h-full min-h-0">
            <div v-if="tab.diff.binary" class="p-4 text-xs text-muted-foreground">
              {{ t("history.binaryDiff") }}
            </div>
            <div v-else-if="tab.diff.tooLarge" class="p-4 text-xs text-muted-foreground">
              {{ t("history.tooLarge") }}
            </div>
            <CodeMirrorDiff
              v-else-if="tab.diff.hunks.length"
              side="unified"
              unified
              :text="''"
              :hunks="tab.diff.hunks"
            />
            <div v-else class="p-4 text-xs text-muted-foreground">{{ t("diff.noDifferences") }}</div>
          </div>
          <div v-else class="p-4 text-xs text-muted-foreground">
            {{ t("history.selectRevision") }}
          </div>
        </div>
      </Pane>
    </Splitpanes>
  </div>
</template>

<style scoped>
.history-list :deep([role="listbox"]:focus-visible) {
  outline: 2px solid rgb(var(--ring));
  outline-offset: -2px;
}
.history-list :deep([role="listbox"]:focus-visible [aria-selected="true"]) {
  outline: 1px solid rgb(var(--ring));
  outline-offset: -1px;
}
</style>
