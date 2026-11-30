<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { FileCode, FileDiff, GitCommitHorizontal, Search, X } from "@lucide/vue";
import { useLayoutStore } from "@/stores/layoutStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useFileViewerStore } from "@/stores/fileViewerStore";
import { useDiffStore } from "@/stores/diffStore";
import { useChangesStore } from "@/stores/changesStore";
import { useLogStore } from "@/stores/logStore";
import { extractActiveSelectionText, findAllMatches } from "@/features/editor/editorSearch";

type SearchHit =
  | {
      key: string;
      kind: "file";
      path: string;
      line: number;
      col: number;
      length: number;
      previewBefore: string;
      previewMatch: string;
      previewAfter: string;
    }
  | {
      key: string;
      kind: "diff";
      tabId: string;
      path: string;
      line: number;
      previewBefore: string;
      previewMatch: string;
      previewAfter: string;
    }
  | {
      key: string;
      kind: "path";
      path: string;
    };

const MAX_TOTAL_HITS = 120;
const MAX_HITS_PER_DOC = 20;

const { t } = useI18n();
const layout = useLayoutStore();
const workspace = useWorkspaceStore();
const fileViewer = useFileViewerStore();
const diffs = useDiffStore();
const changes = useChangesStore();
const log = useLogStore();

const query = ref("");
const caseSensitive = ref(false);
const wholeWord = ref(false);
const inputEl = ref<HTMLInputElement | null>(null);
const panel = ref<HTMLElement | null>(null);
let previousFocus: HTMLElement | null = null;
let focusGeneration = 0;

function buildPreview(text: string, from: number, to: number) {
  const lineStart = text.lastIndexOf("\n", Math.max(0, from - 1)) + 1;
  const nextNl = text.indexOf("\n", to);
  const lineEnd = nextNl < 0 ? text.length : nextNl;
  const line = text.slice(lineStart, lineEnd);
  const col = from - lineStart;
  const len = Math.max(0, to - from);
  const start = Math.max(0, col - 32);
  const end = Math.min(line.length, col + len + 48);
  return {
    col,
    previewBefore: (start > 0 ? "…" : "") + line.slice(start, col),
    previewMatch: line.slice(col, col + len),
    previewAfter: line.slice(col + len, end) + (end < line.length ? "…" : ""),
  };
}

function lineNumberAt(text: string, pos: number): number {
  let line = 1;
  for (let i = 0; i < pos && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

const hits = computed<SearchHit[]>(() => {
  const q = query.value;
  if (!q) return [];
  const results: SearchHit[] = [];
  const opts = { caseSensitive: caseSensitive.value, wholeWord: wholeWord.value, regex: false };

  for (const tab of fileViewer.tabs) {
    if (results.length >= MAX_TOTAL_HITS) break;
    if (!tab.text) continue;
    const found = findAllMatches(tab.text, q, opts);
    let perDoc = 0;
    for (const m of found.matches) {
      if (perDoc >= MAX_HITS_PER_DOC || results.length >= MAX_TOTAL_HITS) break;
      const line = lineNumberAt(tab.text, m.from);
      const preview = buildPreview(tab.text, m.from, m.to);
      results.push({
        key: `file:${tab.id}:${m.from}`,
        kind: "file",
        path: tab.path,
        line,
        col: preview.col,
        length: m.to - m.from,
        previewBefore: preview.previewBefore,
        previewMatch: preview.previewMatch,
        previewAfter: preview.previewAfter,
      });
      perDoc += 1;
    }
  }

  for (const tab of diffs.tabs) {
    if (results.length >= MAX_TOTAL_HITS) break;
    const text = tab.result?.rightText || tab.result?.leftText || "";
    if (!text) continue;
    const found = findAllMatches(text, q, opts);
    let perDoc = 0;
    for (const m of found.matches) {
      if (perDoc >= MAX_HITS_PER_DOC || results.length >= MAX_TOTAL_HITS) break;
      const line = lineNumberAt(text, m.from);
      const preview = buildPreview(text, m.from, m.to);
      results.push({
        key: `diff:${tab.id}:${m.from}`,
        kind: "diff",
        tabId: tab.id,
        path: tab.path,
        line,
        previewBefore: preview.previewBefore,
        previewMatch: preview.previewMatch,
        previewAfter: preview.previewAfter,
      });
      perDoc += 1;
    }
  }

  const seenPaths = new Set<string>();
  const needle = caseSensitive.value ? q : q.toLowerCase();
  const changedFiles = [
    ...(changes.staged ?? []),
    ...(changes.unstaged ?? []),
    ...(changes.unversioned ?? []),
  ];
  for (const item of changedFiles) {
    if (results.length >= MAX_TOTAL_HITS) break;
    if (seenPaths.has(item.path)) continue;
    const hay = caseSensitive.value ? item.path : item.path.toLowerCase();
    if (hay.includes(needle)) {
      seenPaths.add(item.path);
      results.push({
        key: `path:${item.path}`,
        kind: "path",
        path: item.path,
      });
    }
  }

  return results;
});

function restoreFocus() {
  ++focusGeneration;
  previousFocus?.focus({ preventScroll: true });
  previousFocus = null;
}

watch(
  () => layout.globalSearchOpen,
  async (open) => {
    if (open) {
      previousFocus = document.activeElement as HTMLElement | null;
      const seed = extractActiveSelectionText();
      const generation = ++focusGeneration;
      if (seed) query.value = seed;
      await nextTick();
      await nextTick();
      if (generation === focusGeneration && layout.globalSearchOpen) {
        inputEl.value?.focus();
        inputEl.value?.select();
      }
    } else {
      restoreFocus();
    }
  },
  { flush: "sync", immediate: true },
);

watch(
  () => workspace.repoPath,
  () => {
    layout.globalSearchOpen = false;
  },
);

onUnmounted(restoreFocus);

async function openHit(hit: SearchHit) {
  layout.globalSearchOpen = false;
  if (hit.kind === "file") {
    await fileViewer.openAt(hit.path, hit.line, hit.col, hit.length);
  } else if (hit.kind === "diff") {
    diffs.activeId = hit.tabId;
    layout.activeEditorKind = "diff";
  } else {
    await fileViewer.open(hit.path);
  }
}

async function searchInLog() {
  const q = query.value.trim();
  if (!q || !workspace.isRepo) return;
  layout.globalSearchOpen = false;
  layout.bottomOpen = true;
  layout.activeBottomTab = "log";
  await log.setTextFilter(q);
}

function onKey(e: KeyboardEvent) {
  if (e.isComposing) return;
  const buttons = Array.from(
    panel.value?.querySelectorAll<HTMLButtonElement>("button[data-global-hit]:not(:disabled)") ?? [],
  );
  const focused = document.activeElement;
  const index = buttons.indexOf(focused as HTMLButtonElement);
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    layout.globalSearchOpen = false;
  } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    if (!buttons.length) return;
    e.preventDefault();
    const next =
      index < 0
        ? e.key === "ArrowDown"
          ? 0
          : buttons.length - 1
        : (index + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  } else if (e.key === "Enter") {
    e.preventDefault();
    if (index >= 0) buttons[index]?.click();
    else if (focused === inputEl.value) buttons[0]?.click();
  }
}
</script>

<template>
  <div
    v-if="layout.globalSearchOpen"
    data-global-search-overlay
    class="fixed inset-0 z-[60] flex items-start justify-center bg-black/40 pt-[10vh]"
    @click.self="layout.globalSearchOpen = false"
    @keydown="onKey"
  >
    <div
      ref="panel"
      role="dialog"
      aria-modal="true"
      :aria-label="t('globalSearch.title')"
      class="mx-3 flex w-full max-w-2xl flex-col overflow-hidden rounded-lg border bg-popover shadow-lg"
    >
      <div class="flex items-center gap-1.5 border-b px-3 py-2">
        <Search class="h-4 w-4 shrink-0 text-muted-foreground" />
        <input
          ref="inputEl"
          v-model="query"
          data-global-search-input
          class="h-7 flex-1 bg-transparent text-sm outline-none"
          :placeholder="t('globalSearch.placeholder')"
          :aria-label="t('globalSearch.title')"
        />
        <button
          type="button"
          class="h-6 rounded border px-1.5 font-mono text-[11px] transition-colors"
          :class="
            caseSensitive
              ? 'border-ring bg-accent text-foreground'
              : 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
          "
          :title="t('editor.matchCase')"
          :aria-pressed="caseSensitive"
          @click="caseSensitive = !caseSensitive"
        >
          Aa
        </button>
        <button
          type="button"
          class="h-6 rounded border px-1.5 font-mono text-[11px] transition-colors"
          :class="
            wholeWord
              ? 'border-ring bg-accent text-foreground'
              : 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
          "
          :title="t('editor.wholeWord')"
          :aria-pressed="wholeWord"
          @click="wholeWord = !wholeWord"
        >
          \b
        </button>
        <button
          type="button"
          class="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          :aria-label="t('editor.closeFind')"
          @click="layout.globalSearchOpen = false"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>

      <ul class="max-h-96 overflow-auto p-1 text-xs">
        <li v-for="hit in hits" :key="hit.key">
          <button
            type="button"
            data-global-hit
            class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
            @click="openHit(hit)"
          >
            <FileCode v-if="hit.kind === 'file'" class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <FileDiff v-else-if="hit.kind === 'diff'" class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <Search v-else class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />

            <span class="min-w-0 shrink-0 font-medium text-foreground">
              {{ hit.path }}<template v-if="hit.kind !== 'path'">:{{ hit.line }}</template>
            </span>

            <span
              v-if="hit.kind !== 'path'"
              class="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground"
            >
              {{ hit.previewBefore }}<mark class="rounded bg-yellow-400/35 px-0.5 text-foreground">{{ hit.previewMatch }}</mark>{{ hit.previewAfter }}
            </span>
            <span v-else class="ml-auto shrink-0 text-[11px] text-muted-foreground">
              {{ t("globalSearch.changedFile") }}
            </span>
          </button>
        </li>

        <li v-if="query && workspace.isRepo" class="mt-1 border-t pt-1">
          <button
            type="button"
            data-global-hit
            data-global-search-log
            class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:outline-none"
            @click="searchInLog"
          >
            <GitCommitHorizontal class="h-3.5 w-3.5 shrink-0" />
            <span>{{ t("globalSearch.searchInLog", { query: query.trim() }) }}</span>
          </button>
        </li>

        <li v-if="!query" class="px-3 py-4 text-center text-muted-foreground">
          {{ t("globalSearch.hint") }}
        </li>
        <li v-else-if="!hits.length && !workspace.isRepo" class="px-3 py-4 text-center text-muted-foreground">
          {{ t("globalSearch.noResults") }}
        </li>
      </ul>
    </div>
  </div>
</template>
