<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import type { EditorView } from "@codemirror/view";
import { LoaderCircle } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import Skeleton from "@/components/common/Skeleton.vue";
import { useDiffStore } from "@/stores/diffStore";
import { useChangesStore } from "@/stores/changesStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { openDialog } from "@/composables/useDialog";
import HunkChangelistDialog from "./HunkChangelistDialog.vue";
import { rollbackHunk } from "./rollbackHunk";
import { getBackend } from "@/lib/backend";
import { formatErrorMessage, invokeErrorCode } from "@/lib/errors";
import { dismissToast, toast } from "@/composables/useToast";
import { promptDialog } from "@/composables/useConfirm";
import type { IgnoreWhitespace } from "@/lib/backend";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import CodeMirrorDiff from "./CodeMirrorDiff.vue";
import DiffBands from "./DiffBands.vue";
import { buildCollapsedSides, countHunkLines } from "./collapsedDiff";
import { normalizeEolForDisplay } from "./diffPaint";
import { expandUnifiedHunks, unifiedLineMap } from "./expandedDiff";
import { diffViewKey, type DiffPaneScroll } from "./diffViewState";
import {
  changedHunkAnchors,
  hunkActionPath,
  rememberHunkFocus,
  unifiedHunkAnchors,
  type HunkAction,
  type HunkControl,
} from "./hunkActions";

const props = defineProps<{ tabId: string }>();
const { t } = useI18n();
const diffs = useDiffStore();
const changes = useChangesStore();
const workspace = useWorkspaceStore();
const settings = useSettingsStore();

type DiffPane = Pick<InstanceType<typeof CodeMirrorDiff>, "applyScroll" | "getView">;
const connectors = ref<InstanceType<typeof DiffBands> | null>(null);
function refreshBands() {
  connectors.value?.schedule?.();
}
const leftPane = ref<DiffPane | null>(null);
const rightPane = ref<DiffPane | null>(null);
function currentViews(): [EditorView | null, EditorView | null] {
  return [leftPane.value?.getView() ?? null, rightPane.value?.getView() ?? null];
}

function onLeftScroll(pos: DiffPaneScroll) {
  rightPane.value?.applyScroll(pos.left, pos.top);
  if (pos.top !== undefined) refreshBands();
}
function onRightScroll(pos: DiffPaneScroll) {
  leftPane.value?.applyScroll(pos.left, pos.top);
  if (pos.top !== undefined) refreshBands();
}

const tab = computed(() => diffs.tabs.find((t) => t.id === props.tabId));
const result = computed(() => tab.value?.result);

const visibleHunks = computed(() => result.value?.hunks ?? []);
const waitingForTexts = computed(
  () =>
    !tab.value?.collapseUnchanged &&
    !tab.value?.textsLoaded &&
    !result.value?.binary &&
    !result.value?.tooLarge,
);
const unifiedHunks = computed(() =>
  tab.value?.collapseUnchanged
    ? visibleHunks.value
    : expandUnifiedHunks(
        visibleHunks.value,
        result.value?.leftText ?? "",
        result.value?.rightText ?? "",
        tab.value?.ignoreWhitespace === "allAndEmptyLines",
      ),
);

const unifiedNumbers = computed(() => unifiedLineMap(unifiedHunks.value));

const collapsed = computed(() => {
  if (!tab.value?.collapseUnchanged || !visibleHunks.value.length) return null;
  return buildCollapsedSides(visibleHunks.value);
});

const leftText = computed(() => {
  if (collapsed.value) return collapsed.value.left.text;
  return normalizeEolForDisplay(result.value?.leftText ?? "");
});
const rightText = computed(() => {
  if (collapsed.value) return collapsed.value.right.text;
  return normalizeEolForDisplay(result.value?.rightText ?? "");
});

const enableInline = computed(() => countHunkLines(visibleHunks.value) <= 900);

/** Rebuild panes only for this tab's content or display mode. */
const paintKey = computed(() => (tab.value ? diffViewKey(tab.value) : ""));

function localizeSideLabel(label: string | undefined): string {
  if (!label) return "";
  switch (label) {
    case "Staged":
      return t("diff.sideStaged");
    case "Local":
      return t("diff.sideLocal");
    case "HEAD":
      return t("diff.sideHead");
    default:
      return label;
  }
}

const sideSummary = computed(
  () =>
    `${localizeSideLabel(result.value?.leftLabel)} → ${localizeSideLabel(result.value?.rightLabel)}`,
);

const wsModes: { id: IgnoreWhitespace; key: string }[] = [
  { id: "none", key: "diff.wsNone" },
  { id: "trim", key: "diff.wsTrim" },
  { id: "all", key: "diff.wsAll" },
  { id: "allAndEmptyLines", key: "diff.wsAllAndEmpty" },
];

function wsLabel(id: IgnoreWhitespace | undefined): string {
  const mode = wsModes.find((m) => m.id === id) ?? wsModes[0]!;
  return t(mode.key);
}

const whitespaceControl = ref<HTMLElement | null>(null);
const whitespaceFiltered = computed(() => (tab.value?.ignoreWhitespace ?? "none") !== "none");
const filteredEmpty = computed(
  () =>
    whitespaceFiltered.value &&
    !!result.value &&
    !result.value.binary &&
    !result.value.tooLarge &&
    !visibleHunks.value.length &&
    !tab.value?.error,
);

const linePhase = ref<"idle" | "prompt" | "write" | "refresh">("idle");
const stagingLines = computed(() => linePhase.value !== "idle");
const linePending = computed(() => linePhase.value === "write" || linePhase.value === "refresh");
const hunkPhase = ref<"idle" | "choose" | "confirm" | "apply" | "review">("idle");
const hunkBusy = computed(() => hunkPhase.value !== "idle");
let refreshNotice: string | undefined;

function clearRefreshNotice() {
  if (refreshNotice) dismissToast(refreshNotice);
  refreshNotice = undefined;
}

const hunkError = ref("");
let stageGeneration = 0;
let previewGeneration = 0;
// Synchronous invalidation also catches A → B → A navigation in one tick.
watch(
  [
    () => workspace.repoId,
    () => workspace.repoPath,
    () => workspace.navigationToken?.(),
    () => props.tabId,
    () => diffs.activeId,
    () => tab.value?.path,
    () => tab.value?.left,
    () => tab.value?.right,
    () => tab.value?.leftRev,
    () => tab.value?.rightRev,
    () => tab.value?.leftPath,
    () => changes.stagingMode,
    () => settings.settings?.git?.allowPerHunkChangelists,
  ],
  () => {
    stageGeneration += 1;
    linePhase.value = "idle";
    clearRefreshNotice();
    hunkError.value = "";
  },
  { flush: "sync" },
);
watch(
  [() => tab.value?.result, () => tab.value?.loading, () => tab.value?.ignoreWhitespace],
  () => {
    previewGeneration += 1;
  },
  { flush: "sync" },
);
onBeforeUnmount(() => {
  stageGeneration += 1;
  clearRefreshNotice();
});

function showAllChanges() {
  const source = tab.value;
  if (!source || !whitespaceFiltered.value || source.loading || hunkBusy.value || stagingLines.value) return;
  // The quick action disappears when the full comparison opens.
  whitespaceControl.value?.querySelector<HTMLElement>('[role="combobox"]')?.focus({ preventScroll: true });
  void diffs.setIgnoreWhitespace(source.id, "none");
}

const stageableLines = computed(() => {
  const lines = new Set<number>();
  for (const hunk of visibleHunks.value) {
    let number = hunk.newStart;
    for (const line of hunk.lines) {
      if (line.startsWith("+")) lines.add(number);
      if (line.startsWith("+") || line.startsWith(" ")) number += 1;
    }
  }
  return lines;
});
const canStage = computed(
  () =>
    tab.value?.kind === "file" &&
    tab.value.left === "index" &&
    tab.value.right === "worktree" &&
    !tab.value.leftRev &&
    !tab.value.rightRev &&
    (!tab.value.leftPath || tab.value.leftPath === tab.value.path) &&
    !tab.value.loading &&
    !tab.value.error &&
    !whitespaceFiltered.value &&
    stageableLines.value.size > 0 &&
    !result.value?.binary &&
    !result.value?.tooLarge,
);

async function stageSelectedLines() {
  if (!tab.value || !canStage.value || hunkDisabled.value) return;
  const { repoId, repoPath } = workspace;
  if (!repoId || !repoPath || diffs.activeId !== props.tabId) return;
  const { id, path } = tab.value;
  const stageToken = result.value?.stageToken;
  const generation = stageGeneration;
  const preview = previewGeneration;
  const current = () => stageGeneration === generation;
  linePhase.value = "prompt";
  let staged = false;
  try {
    const raw = await promptDialog({
      title: t("diff.stageLinesTitle"),
      message: t("diff.stageLinesPrompt"),
      allowEmpty: false,
    });
    if (!current() || raw == null || !raw.trim()) return;
    if (preview !== previewGeneration || stageToken !== result.value?.stageToken) {
      hunkError.value = t("diff.linesPreviewChanged");
      return;
    }
    const tokens = raw.trim().split(/[,\s]+/);
    const lines = [...new Set(tokens.map(Number))];
    if (
      tokens.some((s) => !/^\d+$/.test(s)) ||
      lines.some((n) => !Number.isInteger(n) || n <= 0 || n > 0xffffffff)
    ) {
      toast({ title: t("diff.noValidLines") });
      return;
    }
    if (lines.some((line) => !stageableLines.value.has(line))) {
      toast({ title: t("diff.onlyChangedLines") });
      return;
    }
    linePhase.value = "write";
    await getBackend().stageLines({ repoId, path: repoPath, filePath: path, lines, stageToken });
    staged = true;
    if (!current()) return;
    linePhase.value = "refresh";
    await refreshHunkView(id, current);
    if (!current()) return;
    toast({
      title: t("diff.linesStaged"),
      description: t("diff.linesStagedCount", { count: lines.length }),
    });
  } catch (error) {
    if (!current()) return;
    if (!staged && invokeErrorCode(error) === "staleDiff") {
      hunkError.value = t("diff.linesPreviewChanged");
      return;
    }
    const notice = toast({
      title: t(staged ? "diff.stagedRefreshFailed" : "diff.stageLinesFailed"),
      description: formatErrorMessage(error),
      tone: staged ? "warning" : "error",
      persistent: true,
    });
    if (staged) {
      refreshNotice = notice;
      hunkError.value = t("diff.linesRefreshHint");
    }
  } finally {
    if (current()) linePhase.value = "idle";
  }
}

const hunkSource = computed(() => {
  const value = tab.value;
  if (
    !value ||
    value.kind !== "file" ||
    value.leftRev ||
    value.rightRev ||
    (value.leftPath && value.leftPath !== value.path) ||
    !result.value ||
    result.value.binary ||
    result.value.tooLarge ||
    !visibleHunks.value.length
  )
    return null;
  if (value.left === "index" && value.right === "worktree") return "local";
  if (value.left === "head" && value.right === "index") return "staged";
  if (
    value.left === "head" &&
    value.right === "worktree" &&
    changes.snapshot?.files.find((file) => file.path === value.path)?.kind !== "unmerged"
  )
    return "changelist";
  return null;
});
const hunkControls = computed<HunkControl[]>(() => {
  if (!hunkSource.value || whitespaceFiltered.value) return [];
  const restore: HunkControl = {
    action: "revert",
    label: t(hunkSource.value === "changelist" ? "diff.restoreHeadBlock" : "diff.restoreIndexBlock"),
    arrow: !tab.value?.unified,
  };
  if (hunkSource.value === "changelist") {
    if (changes.stagingMode || (settings.settings?.git?.allowPerHunkChangelists === false && !changes.partialForPath?.(tab.value!.path))) return [restore];
    const partial = tab.value && changes.partialForPath?.(tab.value.path);
    const names = new Map((changes.changelists?.lists ?? []).map((list) => [list.id, list.name]));
    const labels: Record<number, string> = {};
    const matching =
      partial && JSON.stringify(partial.previewHunks) === JSON.stringify(visibleHunks.value);
    const owners = new Map((partial?.hunks ?? []).map((hunk) => [hunk.index, hunk]));
    for (const hunk of visibleHunks.value) {
      const owner = matching ? owners.get(hunk.index) : undefined;
      if (partial && (!owner || partial.problem)) {
        labels[hunk.index] = t("changelist.reviewRequired");
        continue;
      }
      const listId = owner?.listId ?? changes.listIdForPath(tab.value!.path);
      if (listId !== "default")
        labels[hunk.index] = names.get(listId) ?? t("changelist.reviewRequired");
    }
    return [
      {
        action: "changelist",
        label: t("changelist.moveBlockAction"),
        labels,
        disabled: settings.settings?.git?.allowPerHunkChangelists === false,
      },
      restore,
    ];
  }
  return hunkSource.value === "local"
    ? [
        { action: "stage", label: t("diff.stageHunk") },
        restore,
      ]
    : [{ action: "unstage", label: t("diff.unstageHunk") }];
});
const hunkDisabled = computed(
  () => hunkBusy.value || stagingLines.value || !!tab.value?.loading || !!tab.value?.error || !!hunkError.value,
);
const hunkLegend = computed(() => hunkControls.value.filter((control) => !control.disabled));
const showHunkStatus = computed(
  () =>
    linePending.value ||
    hunkBusy.value ||
    (!tab.value?.error &&
      !hunkError.value &&
      !waitingForTexts.value &&
      (!!hunkSource.value || (filteredEmpty.value && !tab.value?.loading))),
);
const sideHunkAnchors = computed(
  () => collapsed.value?.hunkStarts.map((anchor, i) => ({
    ...anchor,
    line: anchor.line + changedHunkAnchors([visibleHunks.value[i]!])[0]!.line - Math.max(1, visibleHunks.value[i]!.newStart),
  })) ?? changedHunkAnchors(visibleHunks.value),
);
const unifiedAnchors = computed(() =>
  unifiedHunkAnchors(visibleHunks.value, !tab.value?.collapseUnchanged, true),
);

async function refreshHunkView(id: string, current: () => boolean) {
  const refreshed = await Promise.allSettled([changes.refresh(), diffs.reloadTab(id)]);
  if (!current()) return;
  for (const result of refreshed) if (result.status === "rejected") throw result.reason;
  // Both stores record read errors instead of rejecting their refresh promise.
  const error = changes.error || diffs.tabs.find((item) => item.id === id)?.error;
  if (error) throw new Error(error);
}

async function reviewHunks() {
  if (!tab.value || hunkBusy.value || stagingLines.value || tab.value.loading) return;
  const generation = stageGeneration;
  const current = () => generation === stageGeneration;
  hunkPhase.value = "review";
  try {
    await refreshHunkView(tab.value.id, current);
    if (current()) {
      clearRefreshNotice();
      hunkError.value = "";
    }
  } catch (error) {
    if (current()) hunkError.value = `${t("diff.loadFailed")}: ${formatErrorMessage(error)}`;
  } finally {
    hunkPhase.value = "idle";
  }
}

async function runHunk(index: number, action: HunkAction) {
  const source = tab.value;
  if (
    !source ||
    hunkDisabled.value ||
    !hunkControls.value.some((item) => item.action === action && !item.disabled) ||
    !visibleHunks.value.some((hunk) => hunk.index === index)
  )
    return;
  const { repoId, repoPath } = workspace;
  if (!repoId || !repoPath || diffs.activeId !== props.tabId) return;
  const generation = stageGeneration;
  const preview = previewGeneration;
  const current = () => generation === stageGeneration;
  const req = {
    repoId,
    path: repoPath,
    filePath: source.path,
    hunkIndexes: [index],
    expectedHunks: visibleHunks.value.map((hunk) => ({ ...hunk, lines: [...hunk.lines] })),
  };
  const restoreFocus = rememberHunkFocus(index, action);
  // A dialog may outlive the preview it opened from. Keep the controls
  // locked while deciding, but only announce a write once it can start.
  const beginApply = () => {
    if (!current()) return false;
    if (preview !== previewGeneration) {
      hunkError.value = t("diff.hunkPreviewChanged");
      return false;
    }
    hunkPhase.value = "apply";
    return true;
  };
  let applied = false;
  try {
    const backend = getBackend();
    if (action === "changelist") {
      hunkPhase.value = "choose";
      const target = await openDialog(HunkChangelistDialog, {
        path: source.path,
        block: index + 1,
        lists: (changes.changelists?.lists ?? []).map((list) => ({ ...list })),
        problem: changes.partialForPath?.(source.path)?.problem ?? undefined,
      });
      if (!target || typeof target !== "string" || !beginApply()) return;
      await backend.changelistMoveHunks({
        path: repoPath,
        filePath: source.path,
        hunkIndexes: [index],
        expectedHunks: req.expectedHunks,
        targetListId: target,
      });
    } else if (action === "revert") {
      hunkPhase.value = "confirm";
      const restored = await rollbackHunk(
        { ...req, ...(source.left === "head" ? { revertToHead: true } : {}) },
        () => {
          applied = true;
          if (current()) hunkPhase.value = "review";
        },
        beginApply,
      );
      if (!restored) return;
    } else {
      if (!beginApply()) return;
      if (action === "stage") await backend.stageHunks(req);
      else await backend.unstageHunks(req);
    }
    applied = true;
    if (!current()) return;
    hunkPhase.value = "review";
    await refreshHunkView(source.id, current);
    if (current() && action !== "changelist") toast({ title: t("diff.hunkApplied") });
  } catch (error) {
    if (current())
      hunkError.value = `${t(applied ? "diff.hunkRefreshFailed" : "diff.hunkFailed")}: ${formatErrorMessage(error)}`;
  } finally {
    const dismissed = hunkPhase.value === "choose" || hunkPhase.value === "confirm";
    hunkPhase.value = "idle";
    if (dismissed && restoreFocus) {
      await nextTick();
      if (current() && preview === previewGeneration && !hunkDisabled.value) restoreFocus();
    }
  }
}
</script>

<template>
  <div v-if="tab" class="flex h-full min-h-0 flex-col">
    <div class="flex min-h-8 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b bg-dbx-chrome px-2 py-[3px] text-xs">
      <span
        class="min-w-0 truncate font-medium"
        :title="tab.leftPath && tab.leftPath !== tab.path ? `${tab.leftPath} → ${tab.path}` : tab.path"
      >
        <template v-if="tab.leftPath && tab.leftPath !== tab.path">{{ tab.leftPath }} → </template>
        {{ tab.path }}
      </span>
      <span class="text-muted-foreground">{{ sideSummary }}</span>
      <div class="flex-1" />
      <Tip :text="t('toolbar.diffWhitespace')">
        <label
          ref="whitespaceControl"
          class="flex cursor-pointer items-center gap-1 text-[11px] leading-4 text-muted-foreground"
        >
          {{ t("diff.whitespace") }}
          <Select
            :model-value="tab.ignoreWhitespace"
            @update:model-value="
              (v) => {
                if (!tab) return;
                diffs.setIgnoreWhitespace(tab.id, String(v ?? 'none') as IgnoreWhitespace);
              }
            "
          >
            <SelectTrigger class="h-6 w-auto min-w-[9rem] text-[11px]">
              <SelectValue>{{ wsLabel(tab.ignoreWhitespace) }}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="m in wsModes" :key="m.id" :value="m.id">
                {{ t(m.key) }}
              </SelectItem>
            </SelectContent>
          </Select>
        </label>
      </Tip>
      <Tip :text="t('toolbar.diffCollapse')">
        <Button
          size="xs"
          variant="ghost"
          @click="diffs.setCollapseUnchanged(tab.id, !tab.collapseUnchanged)"
        >
          {{ tab.collapseUnchanged ? t("diff.expandUnchanged") : t("diff.collapseUnchanged") }}
        </Button>
      </Tip>
      <Tip :text="t('toolbar.diffLayoutTip')">
        <Button size="xs" variant="ghost" @click="diffs.setUnified(tab.id, !tab.unified)">
          {{ tab.unified ? t("diff.sideBySide") : t("diff.unified") }}
        </Button>
      </Tip>
      <Tip v-if="canStage || linePending" :text="t('toolbar.diffStageLines')">
        <Button
          size="xs"
          variant="outline"
          :disabled="hunkDisabled"
          :aria-busy="linePending"
          @click="stageSelectedLines"
        >
          {{ t("diff.stageSelectedLines") }}
        </Button>
      </Tip>
    </div>

    <div
      v-if="showHunkStatus"
      class="flex shrink-0 items-center gap-2 border-b px-3 py-1 text-[11px] text-muted-foreground"
      role="status"
    >
      <span v-if="hunkPhase === 'choose'">{{ t("diff.hunkChooseList") }}</span>
      <span v-else-if="hunkPhase === 'confirm'">{{ t("diff.hunkConfirmRollback") }}</span>
      <template v-else-if="linePending || hunkBusy || tab.loading">
        <LoaderCircle class="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        <span>{{
          t(linePhase === "write" ? "diff.stagingLines" : hunkPhase === "apply" ? "diff.hunkApplying" : "diff.refreshing")
        }}</span>
      </template>
      <template v-else-if="whitespaceFiltered">
        <span class="min-w-0 flex-1">{{
          t(filteredEmpty ? "diff.filteredNoDifferences" : "diff.hunkWhitespaceHint")
        }}</span>
        <Button
          size="xs"
          variant="outline"
          class="shrink-0"
          :disabled="tab.loading || stagingLines"
          @click="showAllChanges"
        >
          {{ t("diff.showAllChanges") }}
        </Button>
      </template>
      <span v-else class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
        <span v-for="control in hunkLegend" :key="control.action" class="inline-flex min-w-0 items-center gap-1">
          <svg
            class="size-3.5 shrink-0"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path :d="hunkActionPath(control)" />
          </svg>
          {{ control.label }}
        </span>
      </span>
    </div>
    <div
      v-if="hunkError"
      class="flex shrink-0 items-center gap-2 border-b p-2 text-xs text-destructive"
      role="alert"
    >
      <span class="min-w-0 flex-1 break-words">{{ hunkError }}</span>
      <Button
        size="xs"
        variant="outline"
        :disabled="hunkBusy || stagingLines || tab.loading"
        @click="reviewHunks"
        >{{ t("diff.refreshHunks") }}</Button
      >
    </div>

    <div v-if="tab.error && !hunkError" class="space-y-2 border-b p-3 text-xs" role="alert">
      <div>{{ t("diff.loadFailed") }}: {{ tab.error }}</div>
      <Button size="xs" variant="outline" :disabled="tab.loading" @click="diffs.reloadTab(tab.id)">
        {{ t("diff.retry") }}
      </Button>
    </div>
    <div
      v-if="tab.loading && (!result || waitingForTexts || (tab.collapseUnchanged && !visibleHunks.length))"
      class="space-y-2 p-4"
      role="status"
    >
      <div class="text-xs text-muted-foreground">{{ t("diff.loading") }}</div>
      <Skeleton class="h-4 w-2/3" />
      <Skeleton class="h-4 w-1/2" />
      <Skeleton class="h-4 w-3/4" />
      <Skeleton class="mt-4 h-40 w-full" />
    </div>
    <div v-else-if="result?.binary" class="p-4 text-xs">{{ t("diff.binary") }}</div>
    <div v-else-if="result?.tooLarge" class="p-4 text-xs">
      {{ t("diff.tooLarge") }}
    </div>
    <div
      v-else-if="result && !result.hunks.length && tab.collapseUnchanged"
      class="space-y-2 p-4 text-xs leading-5 text-muted-foreground"
    >
      <div v-if="!whitespaceFiltered">{{ t("diff.noDifferences") }}</div>
      <div v-if="result.eolMismatch">{{ t("diff.eolMismatchShort") }}</div>
    </div>
    <div v-else-if="result && !waitingForTexts" class="relative flex min-h-0 flex-1 flex-col">
      <div
        v-if="!result.hunks.length && !whitespaceFiltered"
        class="shrink-0 border-b px-3 py-1.5 text-xs text-muted-foreground"
      >
        {{ t("diff.noDifferences") }}
      </div>
      <div
        v-if="tab.loading && !showHunkStatus"
        class="pointer-events-none absolute right-2 top-2 z-10 rounded-md bg-foreground/80 px-2 py-0.5 text-[10px] leading-4 text-background-solid"
      >
        {{ t("diff.refreshing") }}
      </div>
      <!-- Single bound string + explicit leading: avoids WebView double-paint of split text nodes. -->
      <div
        v-if="result.eolMismatch"
        class="block shrink-0 border-b bg-muted/60 px-3 py-1.5 text-[11px] leading-5 text-muted-foreground"
        role="status"
      >
        {{ t("diff.eolMismatch") }}
      </div>
      <div v-if="tab.unified" class="min-h-0 flex-1">
        <CodeMirrorDiff
          :key="`${paintKey}-u`"
          side="unified"
          unified
          :text="''"
          :hunks="unifiedHunks"
          :line-map="unifiedNumbers"
          :paint-key="paintKey"
          :file-path="tab.path"
          :enable-inline="enableInline"
          :initial-view-state="diffs.getPaneViewState(tabId, 'unified')"
          :hunk-anchors="unifiedAnchors"
          :hunk-controls="hunkControls"
          :hunk-busy="hunkDisabled"
          @hunk-action="runHunk"
          @save-view-state="diffs.savePaneViewState(tabId, $event)"
        />
      </div>
      <div
        v-else
        class="grid min-h-0 flex-1 grid-rows-1"
        :class="visibleHunks.length ? 'grid-cols-[minmax(0,1fr)_32px_minmax(0,1fr)]' : 'grid-cols-2'"
      >
        <div class="min-h-0 border-r">
          <CodeMirrorDiff
            :key="`${paintKey}-L`"
            ref="leftPane"
            side="left"
            :text="leftText"
            :hunks="visibleHunks"
            :paint-key="paintKey"
            :file-path="tab.leftPath || tab.path"
            :changed-lines="collapsed?.left.changed ?? null"
            :line-map="collapsed?.left.lineMap ?? null"
            :enable-inline="enableInline"
            :initial-view-state="diffs.getPaneViewState(tabId, 'left')"
            @save-view-state="diffs.savePaneViewState(tabId, $event)"
            @scroll="onLeftScroll"
            @geometry="refreshBands"
          />
        </div>
        <DiffBands
          v-if="visibleHunks.length"
          ref="connectors"
          :views="currentViews"
          :hunks="visibleHunks"
          :collapsed="!!collapsed"
        />
        <div class="min-h-0">
          <CodeMirrorDiff
            :key="`${paintKey}-R`"
            ref="rightPane"
            side="right"
            :text="rightText"
            :hunks="visibleHunks"
            :paint-key="paintKey"
            :file-path="tab.path"
            :changed-lines="collapsed?.right.changed ?? null"
            :line-map="collapsed?.right.lineMap ?? null"
            :enable-inline="enableInline"
            :initial-view-state="diffs.getPaneViewState(tabId, 'right')"
            :hunk-anchors="sideHunkAnchors"
            :hunk-controls="hunkControls"
            :hunk-busy="hunkDisabled"
            @hunk-action="runHunk"
            @save-view-state="diffs.savePaneViewState(tabId, $event)"
            @scroll="onRightScroll"
            @geometry="refreshBands"
          />
        </div>
      </div>
    </div>
  </div>
</template>
