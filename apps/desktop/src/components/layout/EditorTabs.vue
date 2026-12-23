<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { GitCompareArrows, FolderOpen } from "@lucide/vue";
import EditorTabButton from "./EditorTabButton.vue";
import { confirmDialog } from "@/composables/useConfirm";
import WelcomeView from "@/features/welcome/WelcomeView.vue";
import StagingDiffViewer from "@/features/diff/StagingDiffViewer.vue";
import DiffViewer from "@/features/diff/DiffViewer.vue";
import FileHistoryView from "@/features/history/FileHistoryView.vue";
import RepoAtRevisionView from "@/features/history/RepoAtRevisionView.vue";
import CompareView from "@/features/compare/CompareView.vue";
import MergeViewer from "@/features/merge/MergeViewer.vue";
import FileViewer from "@/features/file/FileViewer.vue";
import EmptyState from "@/components/common/EmptyState.vue";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useDiffStore } from "@/stores/diffStore";
import { useHistoryStore } from "@/stores/historyStore";
import { useCompareStore } from "@/stores/compareStore";
import { useRepoAtRevStore } from "@/stores/repoAtRevStore";
import { useConflictsStore } from "@/stores/conflictsStore";
import { useFileViewerStore } from "@/stores/fileViewerStore";
import { useLayoutStore } from "@/stores/layoutStore";

const { t } = useI18n();
const workspace = useWorkspaceStore();
const diffs = useDiffStore();
const history = useHistoryStore();
const compare = useCompareStore();
const repoAtRev = useRepoAtRevStore();
const conflicts = useConflictsStore();
const fileViewer = useFileViewerStore();
const layout = useLayoutStore();

const activeDiff = computed(() =>
  diffs.activeId ? diffs.tabs.find((t) => t.id === diffs.activeId) : null,
);
const activeHistory = computed(() =>
  history.activeId ? history.tabs.find((t) => t.id === history.activeId) : null,
);
const activeCompare = computed(() =>
  compare.activeId ? compare.tabs.find((t) => t.id === compare.activeId) : null,
);
const activeRepo = computed(() =>
  repoAtRev.activeId ? repoAtRev.tabs.find((t) => t.id === repoAtRev.activeId) : null,
);
const activeFile = computed(() =>
  fileViewer.activeId ? fileViewer.tabs.find((t) => t.id === fileViewer.activeId) : null,
);

type EditorKind = "diff" | "history" | "compare" | "repoAtRev" | "merge" | "file";
type EditorTab = {
  kind: EditorKind;
  id: string;
  title: string;
  dirty: boolean;
  preview: boolean;
  source: object;
};
type CloseScope = "current" | "others" | "right" | "all";
const tabBar = ref<HTMLElement | null>(null);
const closing = ref(false);
const menuEpoch = ref(0);
const tabKey = (tab: EditorTab) => JSON.stringify([tab.kind, tab.id]);
const sameTab = (a: EditorTab, b: EditorTab) =>
  a.kind === b.kind && a.id === b.id && a.source === b.source;
const tabEntries = (
  kind: EditorKind,
  items: { id: string; title: string; dirty?: boolean; commitPreview?: boolean }[] = [],
  isDirty?: (id: string) => boolean,
): EditorTab[] =>
  items.map((source) => ({
    kind,
    id: source.id,
    title: source.title,
    preview: !!source.commitPreview,
    dirty: isDirty ? isDirty(source.id) : !!source.dirty,
    source,
  }));
// This order is also the visible order used by Close Tabs to the Right.
const editorTabs = computed(() => [
  ...tabEntries("diff", diffs.tabs),
  ...tabEntries("history", history.tabs),
  ...tabEntries("compare", compare.tabs),
  ...tabEntries("repoAtRev", repoAtRev.tabs),
  ...tabEntries("merge", conflicts.mergeTabs, (id) => conflicts.hasUnsavedMergeResult(id)),
  ...tabEntries("file", fileViewer.tabs.filter(tab => !tab.comparisonOnly)),
]);

function storeFor(kind: Exclude<EditorKind, "merge">) {
  return { diff: diffs, history, compare, repoAtRev, file: fileViewer }[kind];
}
function isActive(tab: EditorTab) {
  const id = tab.kind === "merge" ? conflicts.activeMergeId : storeFor(tab.kind).activeId;
  return layout.activeEditorKind === tab.kind && id === tab.id;
}
function activateTab(tab: EditorTab) {
  if (tab.kind === "merge") conflicts.activeMergeId = tab.id;
  else storeFor(tab.kind).activeId = tab.id;
  layout.activeEditorKind = tab.kind;
}

watch(
  () => [
    workspace.repoPath,
    workspace.folderPath,
    workspace.navigationToken(),
    workspace.appliedOpenToken(),
  ],
  () => {
    ++menuEpoch.value;
  },
  { flush: "sync" },
);
onBeforeUnmount(() => {
  ++menuEpoch.value;
});

async function closeTabs(target: EditorTab | null, scope: CloseScope) {
  if (closing.value) return;
  const before = editorTabs.value;
  const targetKey = target ? tabKey(target) : null;
  const index = target ? before.findIndex((tab) => sameTab(tab, target)) : -1;
  if (target && index < 0) return;
  const targets = before.filter((tab, i) => {
    if (scope === "all") return true;
    if (scope === "current") return tabKey(tab) === targetKey;
    if (scope === "others") return tabKey(tab) !== targetKey;
    return i > index;
  });
  if (!targets.length) return;
  closing.value = true;
  const epoch = menuEpoch.value;
  try {
    const dirty = targets.filter((tab) => {
      if (tab.kind === "merge") return conflicts.hasUnsavedMergeResult(tab.id);
      if (tab.kind === "file") return !!fileViewer.tabs.find((t) => t.id === tab.id)?.dirty;
      return false;
    });
    if (
      dirty.length &&
      !(await confirmDialog({
        title: t("editorTabs.unsavedTitle"),
        message: t("editorTabs.unsavedMessage", { count: dirty.length }),
        confirmLabel: t("editorTabs.discardAndClose"),
        destructive: true,
      }))
    )
      return;
    if (epoch !== menuEpoch.value) return;
    const current = editorTabs.value;
    const live = new Map(current.map((tab) => [tabKey(tab), tab]));
    const isLive = (tab: EditorTab) => live.get(tabKey(tab))?.source === tab.source;
    // IDs can be reused after close/reopen. Confirmation belongs to the original instances.
    if (scope !== "all" && target && !isLive(target)) return;
    const confirmed = targets.filter(isLive);
    if (!confirmed.length) return;
    const keys = new Set(confirmed.map(tabKey));
    const active = current.find(isActive);
    const activeIndex = active ? current.indexOf(active) : -1;
    const remaining = current.filter((tab) => !keys.has(tabKey(tab)));
    let next = active && !keys.has(tabKey(active)) ? active : undefined;
    if (scope === "others") next = target ?? undefined;
    else if (active && !next) {
      next =
        current.slice(activeIndex + 1).find((tab) => !keys.has(tabKey(tab))) ??
        current
          .slice(0, activeIndex)
          .reverse()
          .find((tab) => !keys.has(tabKey(tab))) ??
        remaining[0];
    }
    for (const tab of confirmed) {
      if (tab.kind === "merge") conflicts.closeMergeTab(tab.id);
      else storeFor(tab.kind).closeTab(tab.id);
    }
    if (next) activateTab(next);
    else if (layout.repositoryMode) layout.activeEditorKind = "welcome";
    else showWorkspace();
    await nextTick();
    if (epoch !== menuEpoch.value) return;
    const focusKey = next ? tabKey(next) : "workspace";
    const activeNow = editorTabs.value.find(isActive);
    if (next ? !activeNow || !sameTab(next, activeNow) : activeNow) return;
    Array.from(tabBar.value?.querySelectorAll<HTMLButtonElement>("[data-editor-key]") ?? [])
      .find((button) => button.dataset.editorKey === focusKey)
      ?.focus({ preventScroll: true });
  } finally {
    closing.value = false;
  }
}

function showWorkspace() {
  if (layout.repositoryMode) {
    layout.showHistory();
    return;
  }
  diffs.activeId = null;
  history.activeId = null;
  compare.activeId = null;
  repoAtRev.activeId = null;
  conflicts.activeMergeId = null;
  fileViewer.activeId = null;
  layout.activeEditorKind = "welcome";
}
</script>

<template>
  <section class="flex h-full min-h-0 flex-col bg-dbx-content"
    :class="{ 'absolute inset-0 z-20': layout.activeEditorKind === 'merge' && conflicts.activeMergeId }">
    <div
      ref="tabBar"
      class="flex h-8 shrink-0 items-center gap-1 overflow-x-auto border-b bg-dbx-content px-1.5 [scrollbar-width:none] text-xs"
    >
      <EditorTabButton
        tab-key="workspace"
        :title="layout.repositoryMode ? t('repoNav.history') : workspace.folderPath ? t('chrome.workspaceTab') : t('chrome.welcomeTab')"
        :active="!layout.repositoryMode && layout.activeEditorKind === 'welcome'"
        :closable="false"
        :has-others="editorTabs.length > 0"
        :has-right="editorTabs.length > 0"
        :has-tabs="editorTabs.length > 0"
        :busy="closing"
        :menu-epoch="menuEpoch"
        @activate="showWorkspace"
        @close="closeTabs(null, $event)"
      />
      <EditorTabButton
        v-for="(tab, index) in editorTabs"
        :key="tabKey(tab)"
        :tab-key="tabKey(tab)"
        :title="tab.title"
        :preview="tab.preview"
        :file-name="tab.kind === 'file' ? tab.title : undefined"
        :dirty="tab.dirty"
        :active="isActive(tab)"
        :closable="true"
        :has-others="editorTabs.length > 1"
        :has-right="index < editorTabs.length - 1"
        :has-tabs="true"
        :busy="closing"
        :menu-epoch="menuEpoch"
        @activate="activateTab(tab)"
        @close="closeTabs(tab, $event)"
      />
    </div>

    <div class="min-h-0 flex-1">
      <StagingDiffViewer
        v-if="layout.activeEditorKind === 'diff' && activeDiff?.staging"
        :key="activeDiff.id"
        :tab-id="activeDiff.id"
      />
      <DiffViewer
        v-else-if="layout.activeEditorKind === 'diff' && activeDiff"
        :key="activeDiff.id"
        :tab-id="activeDiff.id"
      />
      <FileHistoryView
        v-else-if="layout.activeEditorKind === 'history' && activeHistory"
        :tab-id="activeHistory.id"
      />
      <CompareView
        v-else-if="layout.activeEditorKind === 'compare' && activeCompare"
        :tab-id="activeCompare.id"
      />
      <RepoAtRevisionView
        v-else-if="layout.activeEditorKind === 'repoAtRev' && activeRepo"
        :tab-id="activeRepo.id"
      />
      <MergeViewer v-else-if="layout.activeEditorKind === 'merge'" />
      <FileViewer
        v-else-if="layout.activeEditorKind === 'file' && activeFile"
        :tab-id="activeFile.id"
      />
      <WelcomeView v-else-if="!workspace.folderPath" />
      <div v-else-if="layout.repositoryMode" class="grid h-full place-content-center justify-items-center gap-3 text-sm">
        <FolderOpen v-if="layout.activeLeftTab === 'file'" class="size-9 text-muted-foreground" />
        <GitCompareArrows v-else class="size-9 text-muted-foreground" />
        <span>{{ t(layout.activeLeftTab === "file" ? "repoNav.selectFile" : "repoNav.select") }}</span>
        <p v-if="layout.activeLeftTab === 'commit' && layout.commitContent === 'changes'"
          class="px-6 text-center text-xs text-muted-foreground">{{ t("repoNav.hint") }}</p>
      </div>
      <div v-else class="space-y-2 p-6 text-sm">
        <div class="font-medium">{{ t("chrome.workspaceTab") }}</div>
        <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <dt>{{ t("workspace.path") }}</dt>
          <dd class="font-mono text-foreground">{{ workspace.folderPath }}</dd>
          <dt>{{ t("workspace.repository") }}</dt>
          <dd>{{ workspace.isRepo ? t("workspace.yes") : t("workspace.no") }}</dd>
          <dt>{{ t("workspace.branch") }}</dt>
          <dd>{{ workspace.branch?.head ?? "—" }}</dd>
          <dt>{{ t("workspace.git") }}</dt>
          <dd class="font-mono">
            <template v-if="workspace.gitVersion">{{ workspace.gitVersion }}</template>
            <span v-else-if="workspace.gitError" class="text-destructive">
              {{ workspace.gitError }}
            </span>
            <span v-else>{{ t("common.loading") }}</span>
          </dd>
        </dl>
        <p v-if="workspace.gitError" class="text-xs text-destructive">
          {{ t("git.detectHint") }}
        </p>
        <EmptyState
          v-if="workspace.isRepo"
          class="!h-auto !justify-start pt-6"
          :title="t('workspace.ready')"
          :description="t('workspace.readyHint')"
        />
      </div>
    </div>
  </section>
</template>
