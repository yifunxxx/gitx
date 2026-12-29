<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from "vue";
import { PopoverRoot, PopoverTrigger, PopoverPortal, PopoverContent, PopoverAnchor } from "reka-ui";
import { ChevronDown, CircleCheck, History, LoaderCircle, RefreshCw, Search, Settings, TriangleAlert, X } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useSettingsStore } from "@/stores/settingsStore";
import { useChangesStore } from "@/stores/changesStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useCommitStore } from "@/stores/commitStore";
import { useRewriteStore } from "@/stores/rewriteStore";
import { Button } from "@/components/ui/button";
import CommitChangeSummary from "./CommitChangeSummary.vue";
import CommitMessageField from "./CommitMessageField.vue";
import { resolveCommitMessageSettings } from "./commitMessageFormatting";
import { Tip } from "@/components/ui/tooltip";
import { getBackend, type AmendCandidate, type FileChange } from "@/lib/backend";
import { toast } from "@/composables/useToast";
import { formatErrorMessage } from "@/lib/errors";
import { formatCommitTime } from "@/lib/commitTime";
import { openDialog } from "@/composables/useDialog";
import { useRepositoryAction } from "@/composables/useRepositoryAction";

const emit = defineEmits<{ "minimum-height": [height: number] }>();
const toolbar = ref<HTMLElement | null>(null);
const amendFeedback = ref<HTMLElement | null>(null);
const feedback = ref<HTMLElement | null>(null);
const actions = ref<HTMLElement | null>(null);
let rowObserver: ResizeObserver | undefined;

onMounted(() => {
  if (typeof ResizeObserver === "undefined") return;
  if (!toolbar.value || !amendFeedback.value || !feedback.value || !actions.value) return;
  // Observe intrinsic rows, never the flexible field whose height we are setting.
  // Controls wrap independently when the dock is narrow or labels change.
  const rows = [toolbar.value, amendFeedback.value, feedback.value, actions.value];
  rowObserver = new ResizeObserver(() => {
    const height = rows.reduce((sum, row) => sum + row.offsetHeight, 0);
    if (height) emit("minimum-height", Math.max(144, height + 56));
  });
  for (const row of rows) rowObserver.observe(row);
});
onBeforeUnmount(() => rowObserver?.disconnect());

const { t } = useI18n();
const settings = useSettingsStore();
const commit = useCommitStore();
const changes = useChangesStore();
const workspace = useWorkspaceStore();
const options = shallowRef<{
  kind: "author" | "gear";
  anchor: HTMLButtonElement;
  source: ReturnType<typeof captureOperation>;
} | null>(null);
const optionsPanel = ref<HTMLElement | null>(null);
const authorDateId = useId();
const optionsDateInput = ref<HTMLInputElement | null>(null);
const optionsAuthorInput = ref<HTMLInputElement | null>(null);
const optionsGear = ref<InstanceType<typeof Button> | null>(null);
let optionsReturnFocus: typeof options.value = null;
const authorLabel = computed(() => {
  const value = commit.author?.trim() ?? "";
  return value.replace(/\s*<[^<>]*>$/, "") || value;
});
const authorDateLabel = computed(() => {
  if (!commit.authorDate) return "";
  const date = new Date(commit.authorDate).valueOf();
  return Number.isFinite(date) ? formatCommitTime(date / 1000) : "";
});
const historyOpen = ref(false);
const historyList = ref<HTMLElement | null>(null);
let historySource: ReturnType<typeof captureOperation> | null = null;
let historyFromShortcut = false;
let historyReturnToField = false;
const messageField = ref<InstanceType<typeof CommitMessageField> | null>(null);
const submitting = ref(false);
const messageOptions = computed(() => resolveCommitMessageSettings(settings.settings?.git?.commitMessage));
const messageLines = computed(() => commit.message.split(/\r\n?|\n/));
const subjectLength = computed(() => (messageLines.value[0] ?? "").length);
const subjectLimit = computed(() => messageOptions.value.subjectLimit);
const earlierTargetLabel = computed(() => commit.earlierAmend?.subject || commit.earlierAmend?.target.oid);
const needsSubjectSeparator = computed(() =>
  messageOptions.value.blankLineAfterSubject && !!messageLines.value[1]?.trim(),
);
const longBodyLine = computed(() => {
  if (!messageOptions.value.limitBody) return 0;
  const limit = messageOptions.value.bodyLimit;
  return 1 + messageLines.value.findIndex((line, index) => index > 0 && line.length > limit);
});
const marginColumn = computed(() => {
  const { showRightMargin, limitSubject, limitBody, bodyLimit, subjectLimit } = messageOptions.value;
  if (!showRightMargin) return;
  if (limitBody) return bodyLimit;
  if (limitSubject) return subjectLimit;
});
const wrapColumn = computed(() => messageOptions.value.limitBody && messageOptions.value.wrapAtMargin
  ? messageOptions.value.bodyLimit : undefined);

function historyItems() {
  return Array.from(historyList.value?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
}
function onHistoryOpenChange(open: boolean, fromShortcut = false) {
  if (open) {
    const source = captureOperation();
    if (historyDisabled.value || !source.current()) return;
    historySource = source;
    historyFromShortcut = fromShortcut;
    historyReturnToField = false;
  }
  historyOpen.value = open;
}
function onHistoryShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
      !event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
      event.key.toLowerCase() !== "m" || historyDisabled.value || historyOpen.value) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) onHistoryOpenChange(true, true);
}
async function focusHistory(event: Event) {
  event.preventDefault();
  await nextTick();
  if (historyOpen.value && historySource?.current()) historyItems()[0]?.focus({ preventScroll: true });
}
function onHistoryCloseFocus(event: Event) {
  if (historyOpen.value) {
    event.preventDefault();
    return;
  }
  if (!historySource?.current()) event.preventDefault();
  else if (historyReturnToField) {
    event.preventDefault();
    messageField.value?.focus();
  }
  historySource = null;
  historyFromShortcut = historyReturnToField = false;
}
function navigateHistory(event: KeyboardEvent) {
  if (event.key === "Escape") {
    historyReturnToField = historyFromShortcut;
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const items = historyItems();
  if (!items.length) return;
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
    event.key === "ArrowDown" ? (current + 1) % items.length : (current <= 0 ? items.length - 1 : current - 1);
  event.preventDefault();
  event.stopPropagation();
  items[next]?.focus();
}
const commitsAll = computed(
  () =>
    changes.stagingMode &&
    commit.commitAllWhenNothingStaged &&
    !changes.staged.length &&
    !!changes.unstaged.length,
);
const stagedHint = computed(() => commit.stagedFallback ? t("commit.stagedHint") : undefined);
const submitLabel = computed(() => {
  if (commit.committing || submitting.value) return t("operations.commit");
  if (commit.amend) return t("commit.amendCommitAction");
  if (commit.stagedFallback) return t("commit.commitStaged");
  return t(commitsAll.value ? "commit.commitAll" : "actions.commit");
});
const pushLabel = computed(() => {
  if (commit.amend) return t("commit.amendAndPush");
  if (commit.stagedFallback) return t("commit.commitStagedAndPush");
  return t(commitsAll.value ? "commit.commitAllAndPush" : "actions.commitAndPush");
});
const includedFiles = computed(() => {
  const useIndex = commit.stagedFallback || (changes.stagingMode && !commitsAll.value);
  const paths = useIndex || commitsAll.value
    ? (useIndex ? changes.staged : changes.unstaged).map((file) => file.path)
    : changes.checkedPaths;
  if (!paths.length) return [];
  const byPath = new Map<string, FileChange>();
  const files = useIndex ? changes.snapshot?.files : changes.worktreeChanges;
  for (const file of files ?? changes.snapshot?.files ?? []) {
    if (file.kind === "ignored" || file.indexStatus === "!") continue;
    // Recreating a staged deletion can also produce an untracked record at the same path.
    if (useIndex && file.indexStatus === "?") continue;
    byPath.set(file.path, file);
  }
  return [...new Set(paths)].flatMap((path) => {
    const file = byPath.get(path);
    if (!file) return [];
    if (!useIndex) return [file];
    // The worktree can delete or change a file whose index entry is an addition.
    const kind =
      file.indexStatus === "A" ? "added" : file.indexStatus === "D" ? "deleted" : "modified";
    return [{ ...file, kind } as typeof file];
  });
});
const completionPaths = computed(() => includedFiles.value.map((file) => file.path));
const completionScope = computed(() => JSON.stringify([workspace.repoPath, workspace.repoId, workspace.navigationToken()]));
let completionAuthorCache: {
  scope: string;
  identityList?: readonly string[];
  validUntil: number;
  pending?: Promise<readonly string[]>;
} | undefined;
function loadCompletionAuthors(): readonly string[] | Promise<readonly string[]> {
  const source = captureOperation();
  if (!source.path || !source.current()) return [];
  const scope = completionScope.value;
  if (completionAuthorCache?.scope !== scope) completionAuthorCache = { scope, validUntil: 0 };
  const cache = completionAuthorCache;
  if (cache.pending) return cache.pending;
  if (cache.identityList && Date.now() < cache.validUntil) return cache.identityList;
  cache.pending = getBackend().logUsers(source.path)
    .then(({ identities }) => {
      if (!source.current()) return [];
      cache.identityList = identities;
      cache.validUntil = Date.now() + 5 * 60_000;
      return identities;
    })
    .catch(() => source.current() ? cache.identityList ?? [] : [])
    .finally(() => { cache.pending = undefined; });
  return cache.pending;
}
const rewrite = useRewriteStore();
const amendOpen = ref(false);
const amendQuery = ref("");
const amendCandidates = ref<AmendCandidate[]>([]);
const amendListStatus = ref<"loading" | "error" | "ready">("loading");
let amendListRequest = 0;
const amendListId = `amend-targets-${useId()}`;
const lastTarget = "last";
const amendInput = ref<HTMLInputElement>();
const amendActive = ref<string>();
const latestSubject = ref("");
const latestOid = ref("");
const amendTerms = computed(() => amendQuery.value.trim().toLowerCase().split(/\s+/).filter(Boolean));
const visibleAmendTargets = computed(() => {
  const items = [
    { id: lastTarget, label: t("commit.amendLast"), detail: latestSubject.value, oid: latestOid.value, candidate: undefined },
    ...amendCandidates.value.map(candidate => ({ id: candidate.target.oid,
      label: candidate.subject || candidate.target.oid.slice(0, 7), detail: "", oid: candidate.target.oid, candidate })),
  ];
  return items.filter(item => amendTerms.value.every(term =>
    item.label.toLowerCase().includes(term) || item.detail.toLowerCase().includes(term) || item.oid.startsWith(term),
  ));
});
const selectedAmendTarget = computed(() => commit.earlierAmend?.target.oid ?? lastTarget);
const activeAmendTarget = computed(() => visibleAmendTargets.value.find(item => item.id === amendActive.value) ??
  visibleAmendTargets.value.find(item => item.id === selectedAmendTarget.value) ?? visibleAmendTargets.value[0]);
const amendOptionId = (id: string) => `${amendListId}-${id}`;
const amendPattern = computed(() => {
  const terms = [...amendTerms.value].sort((a, b) => b.length - a.length);
  return terms.length ? new RegExp(`(${terms.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi") : null;
});
function highlightAmend(text: string) { return amendPattern.value ? text.split(amendPattern.value) : [text]; }
function navigateAmend(event: KeyboardEvent) {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key === "Enter") {
    event.preventDefault();
    if (activeAmendTarget.value) pickAmend(activeAmendTarget.value.candidate);
    return;
  }
  if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
  const items = visibleAmendTargets.value;
  if (!items.length) return;
  event.preventDefault();
  const index = items.findIndex(item => item.id === activeAmendTarget.value?.id);
  amendActive.value = items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]!.id;
  void nextTick(() => amendInput.value?.ownerDocument.getElementById(amendOptionId(amendActive.value ?? ""))
    ?.scrollIntoView({ block: "nearest" }));
}
function focusAmendSearch(event: Event) {
  if (!amendInput.value) return;
  event.preventDefault();
  amendInput.value.focus();
  const end = amendInput.value.value.length;
  amendInput.value.setSelectionRange(end, end);
}
const captureOperation = useRepositoryAction(() => {
  ++amendListRequest;
  amendOpen.value = false;
  closeOptions();
  optionsReturnFocus = null;
  historySource = null;
  historyOpen.value = false;
});
const modeBusy = computed(() => commit.committing || rewrite.busy || submitting.value);
const historyDisabled = computed(() => modeBusy.value || !commit.messageHistory.length);
watch(historyDisabled, (disabled) => {
  if (disabled) historyOpen.value = false;
});
const submitDisabled = computed(
  () => modeBusy.value || commit.amendLoading || !!commit.amendError || !!commit.changelistBlock || !commit.message.trim(),
);

async function onAmendMenuChange(open: boolean, initialQuery = "") {
  if (open && modeBusy.value) return;
  amendOpen.value = open;
  const request = ++amendListRequest;
  if (!open) return;
  const source = captureOperation();
  if (!source.path || !source.current()) return;
  amendQuery.value = initialQuery;
  amendCandidates.value = [];
  amendActive.value = undefined;
  latestSubject.value = latestOid.value = "";
  amendListStatus.value = "loading";
  const current = () => request === amendListRequest && source.current();
  try {
    const backend = getBackend();
    const path = source.path;
    const [candidates, latest] = await Promise.all([
      backend.commitAmendTargets({ path }),
      backend.logCommitDetails({ path, sha: "HEAD" }).catch(() => null),
    ]);
    if (!current()) return;
    const expected = candidates[0]?.target.expectedHead.oid;
    if (latest && (!expected || latest.sha === expected)) {
      latestSubject.value = latest.subject;
      latestOid.value = latest.sha;
    }
    amendCandidates.value = latest && expected && latest.sha !== expected ? [] : candidates;
    amendListStatus.value = "ready";
  } catch {
    if (current()) amendListStatus.value = "error";
  }
}

function onAmendTriggerKey(event: KeyboardEvent) {
  if (amendOpen.value || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
  const arrow = ["ArrowDown", "ArrowUp"].includes(event.key);
  if (arrow || (event.key.length === 1 && event.key !== " ")) {
    event.preventDefault();
    void onAmendMenuChange(true, arrow ? "" : event.key);
  }
}

function pickAmend(candidate?: AmendCandidate) {
  if (modeBusy.value || !captureOperation().current()) return;
  void onAmendMenuChange(false);
  if (candidate) commit.selectEarlierAmend(candidate);
  else void commit.setAmend(true);
}

async function onAmendChange(e: Event) {
  if (modeBusy.value) return;
  await commit.setAmend((e.target as HTMLInputElement).checked);
}

function restoreMessage(message: string) {
  if (!historySource?.current() || historyDisabled.value || !commit.messageHistory.includes(message)) return;
  historyReturnToField = true;
  commit.message = message;
  historyOpen.value = false;
}

function closeOptions(restoreFocus = false) {
  optionsReturnFocus = restoreFocus ? options.value : null;
  options.value = null;
}
function toggleOptions(kind: "author" | "gear", event: MouseEvent) {
  if (modeBusy.value) return;
  if (options.value?.kind === kind) {
    closeOptions(true);
    return;
  }
  const source = captureOperation();
  const anchor = event.currentTarget;
  if (anchor instanceof HTMLButtonElement && source.current()) {
    optionsReturnFocus = null;
    options.value = { kind, anchor, source };
  }
}
async function focusOptions(event: Event) {
  event.preventDefault();
  await focusOptionsPanel(options.value);
}
watch(options, (opened, previous) => {
  if (opened && previous && opened.kind !== previous.kind) void focusOptionsPanel(opened);
});
async function focusOptionsPanel(opened: typeof options.value) {
  await nextTick();
  if (!opened?.source.current() || options.value !== opened) return;
  if (opened.kind === "author") {
    optionsAuthorInput.value?.focus({ preventScroll: true });
    optionsAuthorInput.value?.select();
  } else optionsPanel.value?.focus({ preventScroll: true });
}
function focusOptionsOrigin(event: Event) {
  event.preventDefault();
  const origin = optionsReturnFocus;
  optionsReturnFocus = null;
  if (!origin?.source.current() || options.value) return;
  const anchor = origin.anchor.isConnected ? origin.anchor : optionsGear.value?.$el;
  anchor?.focus({ preventScroll: true });
}
function clearAuthorDate() {
  if (modeBusy.value || !options.value?.source.current()) return;
  commit.authorDate = "";
  optionsDateInput.value?.focus({ preventScroll: true });
}
function keepOptionsOnTrigger(event: Event) {
  if (event.target instanceof Element && event.target.closest("[data-commit-options-trigger]"))
    event.preventDefault();
}
const canRunChecks = computed(
  () => !modeBusy.value && !commit.amendLoading && !commit.amendError && !commit.changelistBlock,
);
async function runChecks(fromOptions = false) {
  if (!canRunChecks.value || !captureOperation().current()) return;
  if (fromOptions) {
    if (!options.value?.source.current()) return;
    closeOptions(true);
  }
  await commit.runChecks().catch(() => undefined);
}

async function submit(push = false) {
  if (submitDisabled.value) return;
  const source = captureOperation();
  if (!source.current()) return;
  submitting.value = true;
  try {
    let result;
    try {
      result = await commit.commit();
    } catch {
      // The store reports current-session failures and preserves the draft.
      return;
    }
    if (!push || !result?.sha || !source.current()) return;
    const { default: PushDialog } = await import("@/features/sync/PushDialog.vue");
    if (source.current()) await openDialog(PushDialog, {});
  } catch (error) {
    if (source.current()) toast({ title: formatErrorMessage(error), tone: "error" });
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <PopoverRoot :open="historyOpen" @update:open="onHistoryOpenChange">
  <div class="flex h-full min-h-0 flex-col overflow-y-auto bg-sidebar [container-type:inline-size]" data-commit-composer @keydown.capture="onHistoryShortcut">
    <div
      ref="toolbar"
      class="commit-summary-host flex min-h-8 min-w-0 shrink-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-2 py-0.5 text-xs"
      data-commit-message-toolbar
    >
      <div class="commit-amend-tools flex max-w-full items-center gap-1">
        <Tip :text="t('commit.amendTip')">
          <label class="flex shrink-0 cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              :checked="commit.amend"
              :disabled="modeBusy"
              @change="onAmendChange"
            />
            {{ t("commit.amend") }}
          </label>
        </Tip>
        <PopoverRoot :open="amendOpen" @update:open="onAmendMenuChange">
          <PopoverTrigger as-child>
            <button
              type="button"
              class="flex h-6 min-w-0 max-w-28 items-center gap-1 rounded px-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              :disabled="modeBusy"
              :title="earlierTargetLabel || t('commit.amendTargetTip')"
              :aria-description="earlierTargetLabel"
              :aria-label="t('commit.amendTargetTip')"
              aria-haspopup="listbox"
              data-amend-target-trigger
              @keydown="onAmendTriggerKey"
            >
              <template v-if="commit.earlierAmend">
                <span class="commit-target-subject truncate">{{ commit.earlierAmend.subject || commit.earlierAmend.target.oid.slice(0, 7) }}</span>
                <span class="commit-target-id hidden truncate font-mono">{{ commit.earlierAmend.target.oid.slice(0, 7) }}</span>
              </template>
              <ChevronDown :size="13" class="shrink-0" />
            </button>
          </PopoverTrigger>
          <PopoverPortal>
            <PopoverContent
              align="start"
              :side-offset="4"
              :collision-padding="8"
              class="z-[70] flex w-max min-w-[min(280px,calc(100vw-16px))] max-w-[min(520px,calc(100vw-16px))] flex-col rounded-lg border border-border bg-popover p-1 text-xs text-popover-foreground shadow-md"
              :aria-label="t('commit.amendTargetTip')"
              data-amend-target-list
              @open-auto-focus="focusAmendSearch"
            >
              <label class="flex h-8 items-center gap-2 border-b border-border px-2 text-muted-foreground">
                <Search :size="13" aria-hidden="true" />
                <input
                  ref="amendInput"
                  v-model="amendQuery"
                  role="combobox"
                  aria-expanded="true"
                  aria-autocomplete="list"
                  :aria-controls="amendListId"
                  :aria-activedescendant="activeAmendTarget && amendOptionId(activeAmendTarget.id)"
                  :aria-label="t('commit.amendSearch')"
                  :placeholder="t('commit.amendSearch')"
                  class="min-w-0 flex-1 bg-transparent text-foreground outline-none"
                  @input="amendActive = undefined"
                  @keydown="navigateAmend"
                />
              </label>
              <div :id="amendListId" class="max-h-[140px] overflow-y-auto py-0.5" role="listbox" :aria-label="t('commit.amendTargetTip')">
                <div
                  v-for="item in visibleAmendTargets"
                  :id="amendOptionId(item.id)"
                  :key="item.id"
                  role="option"
                  :aria-selected="item.id === selectedAmendTarget"
                  :title="item.oid ? `${item.oid.slice(0, 7)} ${item.detail || item.label}` : item.label"
                  class="flex h-7 cursor-pointer items-center gap-2 rounded px-2"
                  :class="item.id === activeAmendTarget?.id ? 'bg-selection text-selection-foreground' : 'hover:bg-hover-surface'"
                  @pointermove="amendActive = item.id"
                  @mousedown.prevent
                  @click="pickAmend(item.candidate)"
                >
                  <span class="min-w-0 truncate" :class="{ 'font-semibold': !item.candidate }">
                    <template v-for="(piece, index) in highlightAmend(item.label)" :key="index">
                      <mark v-if="index % 2" class="rounded-sm bg-amber-400/35 text-inherit">{{ piece }}</mark><template v-else>{{ piece }}</template>
                    </template>
                  </span>
                  <span v-if="item.detail" class="min-w-0 truncate opacity-70">
                    <template v-for="(piece, index) in highlightAmend(item.detail)" :key="index">
                      <mark v-if="index % 2" class="rounded-sm bg-amber-400/35 text-inherit">{{ piece }}</mark><template v-else>{{ piece }}</template>
                    </template>
                  </span>
                </div>
              </div>
              <div v-if="amendListStatus !== 'ready' || !visibleAmendTargets.length" class="px-2 py-1 text-muted-foreground" role="status">
                {{ t(amendListStatus === 'loading' ? 'commit.amendListLoading' : amendListStatus === 'error' ? 'commit.amendListFailed' : 'commit.amendNoMatches') }}
              </div>
            </PopoverContent>
          </PopoverPortal>
        </PopoverRoot>
        <PopoverTrigger as-child>
          <Button
            size="icon"
            variant="ghost"
            class="size-7 shrink-0"
            :disabled="historyDisabled"
            aria-haspopup="menu"
            aria-keyshortcuts="Control+M"
            :aria-label="t('commit.messageHistory')"
            :title="t('commit.messageHistory')"
            data-commit-message-history
          >
            <History class="size-4" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent
            side="top"
            align="start"
            :side-offset="3"
            role="presentation"
            class="commit-history-popup z-[70] overflow-y-auto rounded-md border bg-popover p-1 font-mono text-popover-foreground shadow-lg outline-none"
            :style="{ '--history-columns': `${subjectLimit}ch` }"
            @open-auto-focus="focusHistory"
            @close-auto-focus="onHistoryCloseFocus"
          >
            <div
              ref="historyList"
              role="menu"
              :aria-label="t('commit.recentMessages')"
              class="commit-history-list"
              data-commit-message-history-list
              @keydown.capture="navigateHistory"
            >
              <button
                v-for="message in commit.messageHistory"
                :key="message"
                type="button"
                role="menuitem"
                tabindex="-1"
                class="commit-history-item block w-full truncate rounded px-2 text-left hover:bg-accent focus:bg-accent focus:outline-none"
                :title="message"
                @click="restoreMessage(message)"
              >
                {{ message.replace(/\r\n?|\n/g, " ⏎ ") }}
              </button>
            </div>
          </PopoverContent>
        </PopoverPortal>
      </div>
      <div class="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-2 empty:hidden">
        <span
          v-if="messageOptions.limitSubject && subjectLength > subjectLimit"
          class="shrink-0 text-[11px] text-amber-600 dark:text-amber-400"
          :title="t('commit.subjectLength')"
          >{{ subjectLength }}/{{ subjectLimit }}</span
        >
        <CommitChangeSummary :files="includedFiles" :staged-hint="stagedHint" />
      </div>
    </div>
    <div class="flex min-h-12 flex-1 flex-col overflow-y-auto">
      <PopoverAnchor as-child>
        <CommitMessageField
          ref="messageField"
          v-model="commit.message"
          :placeholder="t('commit.messagePlaceholder')"
          :ariaLabel="t('commit.messagePlaceholder')"
          :margin="marginColumn"
          :wrap-column="wrapColumn"
          :completion-paths="completionPaths"
          :completion-scope="completionScope"
          :load-completion-authors="loadCompletionAuthors"
          @submit="
            (push) => {
              if (!submitDisabled) void submit(push);
            }
          "
        />
      </PopoverAnchor>
      <div ref="amendFeedback" class="shrink-0" :role="commit.amendLoading ? 'status' : undefined">
        <div v-if="commit.amendLoading" class="px-2 py-1.5 text-xs text-muted-foreground">
          {{ t("commit.amendLoading") }}
        </div>
        <div
          v-else-if="commit.amendError"
          role="alert"
          class="flex flex-wrap items-center gap-1 px-2 py-1 text-xs"
        >
          <span class="max-h-16 min-w-0 overflow-y-auto text-destructive [overflow-wrap:anywhere]">
            {{ t("commit.amendLoadFailed") }} {{ commit.amendError }}
          </span>
          <Button size="sm" variant="outline" :disabled="modeBusy" @click="commit.setAmend(true)">
            {{ t("commit.amendRetry") }}
          </Button>
        </div>
      </div>
    </div>
    <PopoverRoot :open="!!options" @update:open="(open) => { if (!open && options) closeOptions(); }">
    <div class="commit-feedback overflow-y-auto [overflow-wrap:anywhere]">
      <div ref="feedback">
        <div
          v-if="commit.changelistBlock"
          role="status"
          data-commit-changelist-feedback
          class="flex min-h-6 items-start gap-1.5 px-2 py-1 text-xs text-muted-foreground"
        >
          <LoaderCircle
            v-if="commit.changelistBlock === 'changelist.reading'"
            class="mt-0.5 size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
          {{ t(commit.changelistBlock) }}
        </div>
        <div
          v-if="needsSubjectSeparator"
          role="status"
          data-commit-message-inspection
          class="flex h-6 min-w-0 shrink-0 items-center justify-between gap-1 px-2 text-[11px] text-amber-700 dark:text-amber-300"
        >
          <span class="min-w-0 truncate" :title="t('commit.missingBlankLine')">{{ t("commit.missingBlankLine") }}</span>
          <button
            type="button"
            class="shrink-0 rounded text-accent-ink hover:underline focus-visible:outline-ring"
            @click="messageField?.addSubjectSeparator()"
          >
            {{ t("commit.addBlankLine") }}
          </button>
        </div>
        <div
          v-if="longBodyLine"
          role="status"
          data-commit-body-inspection
          class="flex h-6 min-w-0 shrink-0 items-center justify-between gap-1 px-2 text-[11px] text-amber-700 dark:text-amber-300"
        >
          <span class="min-w-0 truncate" :title="t('commit.bodyLineTooLong', { line: longBodyLine, limit: messageOptions.bodyLimit })">
            {{ t("commit.bodyLineTooLong", { line: longBodyLine, limit: messageOptions.bodyLimit }) }}
          </span>
          <button
            type="button"
            class="shrink-0 rounded text-accent-ink hover:underline focus-visible:outline-ring"
            @click="messageField?.reformatBody(messageOptions.bodyLimit)"
          >
            {{ t("commit.reformatBody") }}
          </button>
        </div>
        <div
          v-if="commit.checking || commit.checkResult"
          class="flex min-h-6 min-w-0 shrink-0 items-start gap-2 px-2 pt-1 text-xs"
          data-commit-check-feedback
        >
          <div class="flex min-w-0 flex-1 items-start gap-1.5 py-1" role="status">
            <LoaderCircle v-if="commit.checking" class="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
            <CircleCheck v-else-if="commit.checkResult?.status === 'passed' && !commit.checkResult.stale" class="size-3.5 shrink-0 text-green-700 dark:text-green-400" aria-hidden="true" />
            <TriangleAlert v-else class="size-3.5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
            <div class="min-w-0">
              <div>{{ t(commit.checking ? "commit.checksRunning" : commit.checkResult?.stale ? "commit.checksStale" : commit.checkResult?.status === "passed" ? "commit.checksPassed" : "commit.checksFailed") }}</div>
              <div
                v-if="!commit.checking && commit.checkResult?.status === 'failed' && !commit.checkResult.stale"
                class="max-h-16 overflow-auto overscroll-contain whitespace-pre-wrap break-words text-muted-foreground [overflow-wrap:anywhere]"
                data-commit-check-detail
              >{{ commit.checkResult.detail }}</div>
            </div>
          </div>
          <Button
            v-if="!commit.checking"
            size="icon"
            variant="ghost"
            class="size-6 shrink-0"
            :aria-label="t('commit.rerunChecks')"
            :title="t('commit.rerunChecks')"
            :disabled="!canRunChecks"
            @click="runChecks()"
          ><RefreshCw class="size-3.5" aria-hidden="true" /></Button>
        </div>
        <div
          v-if="authorLabel || authorDateLabel || options?.kind === 'author'"
          class="flex min-w-0 shrink-0 flex-wrap items-baseline gap-x-1 px-3 pt-1 text-xs text-muted-foreground"
          data-commit-author-summary
        >
          <template v-if="authorLabel || options?.kind === 'author'">
            <span>{{ t("commit.byAuthor") }}</span>
            <button
              type="button"
              class="min-w-0 truncate rounded text-accent-ink hover:underline focus-visible:outline-ring"
              data-commit-options-trigger="author"
              aria-haspopup="dialog"
              :aria-expanded="options?.kind === 'author'"
              :aria-label="t('commit.editAuthor')"
              :title="commit.author"
              :disabled="modeBusy"
              @click="toggleOptions('author', $event)"
            >{{ authorLabel || t("commit.editAuthor") }}</button>
          </template>
          <span v-if="authorDateLabel" :title="t('commit.authorDate')">{{ authorDateLabel }}</span>
        </div>
      </div>
    </div>
    <div ref="actions" class="commit-actions flex min-w-0 shrink-0 flex-wrap items-center gap-1.5" data-commit-actions>
      <button
        type="button"
        class="inline-flex h-7 min-w-min shrink-0 items-center justify-center rounded bg-primary px-2 text-center text-xs leading-none font-medium text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45"
        :disabled="submitDisabled"
        :title="stagedHint ?? submitLabel"
        :aria-description="stagedHint"
        @click="submit()"
      >
        {{ submitLabel }}
      </button>
      <Button
        size="sm"
        variant="outline"
        class="commit-push h-auto min-h-7 min-w-0 border-border bg-background px-2.5 py-1 text-xs leading-[1.3] transition-colors hover:bg-accent"
        data-commit-push
        :disabled="submitDisabled"
        :aria-label="pushLabel"
        :title="stagedHint ?? pushLabel"
        :aria-description="stagedHint"
        @click="submit(true)"
      >
        <span class="min-w-0">{{ pushLabel }}</span>
      </Button>
      <Button
        ref="optionsGear"
        size="icon"
        variant="ghost"
        class="ml-auto size-7 shrink-0"
        data-commit-options-trigger="gear"
        aria-haspopup="dialog"
        :aria-expanded="options?.kind === 'gear'"
        :disabled="modeBusy"
        :aria-label="t('commit.options')"
        :title="t('commit.options')"
        @click="toggleOptions('gear', $event)"
      >
        <Settings class="size-4" aria-hidden="true" />
      </Button>
    </div>
    <PopoverAnchor :reference="options?.anchor" as="span" class="hidden" />
        <PopoverPortal>
          <PopoverContent
            side="top"
            align="start"
            :side-offset="4"
            :aria-label="t('commit.options')"
            class="commit-options-popup z-[70] overflow-y-auto rounded-md border bg-popover px-4 pt-1 pb-3 text-[13px] text-popover-foreground shadow-lg outline-none"
            @open-auto-focus="focusOptions"
            @close-auto-focus="focusOptionsOrigin"
            @escape-key-down.prevent="closeOptions(true)"
            @interact-outside="keepOptionsOnTrigger"
          >
            <div ref="optionsPanel" tabindex="-1" class="outline-none">
            <fieldset class="min-w-0" :disabled="modeBusy">
              <legend class="sr-only">Git</legend>
              <div aria-hidden="true" class="commit-options-title">Git</div>
              <div class="commit-options-body">
              <label class="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-2">
                {{ t("commit.author") }}
                <input
                  ref="optionsAuthorInput"
                  v-model="commit.author"
                  autocomplete="off"
                  :placeholder="commit.amend ? t('commit.keepAuthor') : 'Name <email@example.com>'"
                  class="w-full rounded-md border bg-background px-2 py-1 outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
              </label>
              <div class="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-2">
                <label :for="authorDateId">{{ t("commit.authorDate") }}</label>
                <div class="flex min-w-0 flex-wrap items-center justify-end gap-1">
                  <input
                    :id="authorDateId"
                    ref="optionsDateInput"
                    v-model="commit.authorDate"
                    type="datetime-local"
                    step="1"
                    :title="commit.amend ? t('commit.keepAuthorDate') : t('commit.defaultAuthorDate')"
                    class="min-w-0 flex-[1_1_min(100%,185px)] rounded-md border bg-background px-2 py-1 outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                  <Button
                    v-if="commit.authorDate"
                    size="icon"
                    variant="ghost"
                    class="size-6 shrink-0"
                    :aria-label="t('commit.clearAuthorDate')"
                    :title="t('commit.clearAuthorDate')"
                    @click="clearAuthorDate"
                  ><X class="size-3.5" aria-hidden="true" /></Button>
                </div>
              </div>
              <label class="flex items-center gap-2" :title="t('commit.signOffTip')">
                <input v-model="commit.signOff" type="checkbox" class="accent-foreground" />
                {{ t("commit.signOff") }}
              </label>
              <label v-if="changes.stagingMode" class="flex items-center gap-2">
                <input
                  v-model="commit.commitAllWhenNothingStaged"
                  type="checkbox"
                  class="accent-foreground"
                />
                {{ t("commit.commitAllWhenNothingStaged") }}
              </label>
              </div>
            </fieldset>
            <fieldset class="min-w-0" :disabled="modeBusy">
              <legend class="sr-only">{{ t("commit.commitChecks") }}</legend>
              <div aria-hidden="true" class="commit-options-title">{{ t("commit.commitChecks") }}</div>
              <div class="commit-options-body">
              <label class="flex items-center gap-2">
                <input v-model="commit.runHooks" type="checkbox" class="accent-foreground" />
                {{ t("commit.runHooks") }}
              </label>
              <label class="flex items-center gap-2">
                <input v-model="commit.checkWhitespace" type="checkbox" class="accent-foreground" />
                {{ t("commit.checkWhitespace") }}
              </label>
              </div>
            </fieldset>
            <button
              type="button"
              data-run-commit-checks
              class="mt-3 w-fit rounded text-accent-ink hover:underline focus-visible:outline-ring"
              :disabled="!canRunChecks"
              @click="runChecks(true)"
            >
              {{ t("commit.runChecks") }}
            </button>
            </div>
          </PopoverContent>
        </PopoverPortal>
    </PopoverRoot>
  </div>
  </PopoverRoot>
</template>

<style scoped>
.commit-feedback:has(> div:not(:empty)) {
  min-height: 24px;
}
@container (max-width: 200px) {
  .commit-summary-host {
    padding-inline: 4px;
  }
  .commit-amend-tools {
    gap: 2px;
  }
  .commit-amend-tools [data-amend-target-trigger] {
    min-width: 17px;
    padding-inline: 2px;
  }
  .commit-amend-tools [data-commit-message-history] {
    width: 24px;
  }
}
@container (max-width: 175px) {
  .commit-target-subject {
    display: none;
  }
  .commit-target-id {
    display: block;
  }
}
@container (max-width: 160px) {
  .commit-amend-tools:has(.commit-target-id) {
    flex-wrap: wrap;
    width: 100%;
  }
  .commit-amend-tools:has(.commit-target-id) > label {
    flex-basis: 100%;
  }
  .commit-amend-tools [data-amend-target-trigger] {
    max-width: calc(100% - 28px);
  }
}
@container (max-width: 102px) {
  .commit-amend-tools {
    flex-wrap: wrap;
  }
}
.commit-history-popup {
  --history-row: max(24px, calc(1em + 8px));
  min-width: min(180px, calc(100vw - 16px));
  max-width: calc(100vw - 16px);
  max-height: calc(7 * var(--history-row) + 10px);
  overflow-x: hidden;
  font-size: 12.5px;
}
.commit-history-list {
  max-width: calc(var(--history-columns) + 24px);
}
.commit-history-item {
  height: var(--history-row);
}

.commit-options-popup {
  width: min(384px, calc(100vw - 16px));
  max-height: min(560px, 80vh, var(--reka-popover-content-available-height, 80vh));
}
.commit-options-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 10px 0 6px;
}
.commit-options-title::after {
  content: "";
  height: 1px;
  flex: 1;
  background: rgb(var(--border));
}
.commit-options-body {
  display: grid;
  gap: 6px;
  padding-inline-start: 16px;
}
.commit-actions {
  padding: 8px 6px 10px 10px;
}
@container (max-width: 190px) {
  .commit-actions {
    gap: 4px;
    padding: 4px;
  }
  .commit-actions > button:first-child {
    min-width: 0;
    max-width: 100%;
    height: auto;
    min-height: 28px;
    white-space: normal;
    overflow-wrap: anywhere;
  }
}
.commit-push {
  flex: 0 1 auto;
}
.commit-push > span {
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
