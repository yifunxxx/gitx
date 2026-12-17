<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { PopoverRoot, PopoverTrigger, PopoverPortal, PopoverContent } from "reka-ui";
import { ChevronDown, Upload, History, Search, Settings } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useSettingsStore } from "@/stores/settingsStore";
import { useChangesStore } from "@/stores/changesStore";
import { useCommitStore } from "@/stores/commitStore";
import { useRewriteStore } from "@/stores/rewriteStore";
import { Button } from "@/components/ui/button";
import CommitChangeSummary from "./CommitChangeSummary.vue";
import CommitMessageField from "./CommitMessageField.vue";
import { resolveCommitMessageSettings } from "./commitMessageFormatting";
import { Tip } from "@/components/ui/tooltip";
import { getBackend, type AmendCandidate } from "@/lib/backend";
import { toast } from "@/composables/useToast";
import { formatErrorMessage } from "@/lib/errors";
import { openDialog } from "@/composables/useDialog";
import { useRepositoryAction } from "@/composables/useRepositoryAction";

const emit = defineEmits<{ "inspection-rows": [rows: number] }>();
const { t } = useI18n();
const settings = useSettingsStore();
const commit = useCommitStore();
const changes = useChangesStore();
const optionsOpen = ref(false);
const historyOpen = ref(false);
const messageField = ref<InstanceType<typeof CommitMessageField> | null>(null);
const submitting = ref(false);
const messageOptions = computed(() => resolveCommitMessageSettings(settings.settings?.git?.commitMessage));
const messageLines = computed(() => commit.message.split(/\r\n?|\n/));
const subjectLength = computed(() => (messageLines.value[0] ?? "").length);
const subjectLimit = computed(() => messageOptions.value.subjectLimit);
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
watch([needsSubjectSeparator, longBodyLine], ([blank, long]) => {
  emit("inspection-rows", Number(blank) + Number(!!long));
}, { immediate: true });


function navigateHistory(event: KeyboardEvent) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const items = Array.from((event.currentTarget as HTMLElement).querySelectorAll("button"));
  if (!items.length) return;
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? items.length - 1
        : event.key === "ArrowDown"
          ? (current + 1) % items.length
          : current <= 0
            ? items.length - 1
            : current - 1;
  event.preventDefault();
  items[next]?.focus();
}
const commitsAll = computed(
  () =>
    changes.stagingMode &&
    commit.commitAllWhenNothingStaged &&
    !changes.staged.length &&
    !!changes.unstaged.length,
);
const submitLabel = computed(() => t(commit.amend
  ? "commit.amendCommitAction" : commitsAll.value ? "commit.commitAll" : "actions.commit"));
const pushLabel = computed(() => t(commit.amend
  ? "commit.amendAndPush" : commitsAll.value ? "commit.commitAllAndPush" : "actions.commitAndPush"));
const includedFiles = computed(() => {
  const paths = changes.stagingMode
    ? (commitsAll.value ? changes.unstaged : changes.staged).map((file) => file.path)
    : changes.checkedPaths;
  const byPath = new Map((changes.snapshot?.files ?? []).map((file) => [file.path, file]));
  return [...new Set(paths)].flatMap((path) => {
    const file = byPath.get(path);
    if (!file || file.kind === "ignored" || file.indexStatus === "!") return [];
    if (!changes.stagingMode || commitsAll.value) return [file];
    // The worktree can delete or change a file whose index entry is an addition.
    const kind =
      file.indexStatus === "A" ? "added" : file.indexStatus === "D" ? "deleted" : "modified";
    return [{ ...file, kind } as typeof file];
  });
});
const rewrite = useRewriteStore();
const amendOpen = ref(false);
const amendQuery = ref("");
const amendCandidates = ref<AmendCandidate[]>([]);
const amendListStatus = ref<"loading" | "error" | "ready">("loading");
let amendListRequest = 0;
const visibleAmendCandidates = computed(() => {
  const query = amendQuery.value.trim().toLowerCase();
  return amendCandidates.value.filter(({ subject, target }) =>
    subject.toLowerCase().includes(query) || target.oid.startsWith(query),
  );
});
const captureOperation = useRepositoryAction(() => {
  ++amendListRequest;
  amendOpen.value = false;
  optionsOpen.value = false;
  historyOpen.value = false;
});
const modeBusy = computed(() => commit.committing || rewrite.busy || submitting.value);
const submitDisabled = computed(
  () => modeBusy.value || commit.amendLoading || !!commit.amendError || !commit.message.trim(),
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
  amendListStatus.value = "loading";
  const current = () => request === amendListRequest && source.current();
  try {
    const candidates = await getBackend().commitAmendTargets({ path: source.path });
    if (!current()) return;
    amendCandidates.value = candidates;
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

async function restoreMessage(message: string) {
  commit.message = message;
  historyOpen.value = false;
  await nextTick();
  messageField.value?.focus();
}

async function runChecks() {
  if (modeBusy.value) return;
  optionsOpen.value = false;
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
  <div class="flex h-full min-h-0 flex-col bg-sidebar" data-commit-composer>
    <div
      class="commit-summary-host flex h-8 min-w-0 shrink-0 flex-nowrap items-center gap-x-2 overflow-x-auto px-2 text-xs [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      data-commit-message-toolbar
    >
      <Tip :text="t('commit.amendTip')">
        <label class="flex cursor-pointer items-center gap-1.5">
          <input
            type="checkbox"
            class="accent-[rgb(var(--workbench-accent))]"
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
            class="flex h-6 max-w-28 items-center gap-1 rounded px-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            :disabled="modeBusy"
            :title="commit.earlierAmend?.subject || t('commit.amendTargetTip')"
            :aria-label="t('commit.amendTargetTip')"
            data-amend-target-trigger
            @keydown="onAmendTriggerKey"
          >
            <span v-if="commit.earlierAmend" class="truncate">{{ commit.earlierAmend.subject || commit.earlierAmend.target.oid.slice(0, 7) }}</span>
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
            @keydown="navigateHistory"
          >
            <label class="flex h-8 items-center gap-2 border-b border-border px-2 text-muted-foreground">
              <Search :size="13" />
              <input
                v-model="amendQuery"
                :aria-label="t('commit.amendSearch')"
                :placeholder="t('commit.amendSearch')"
                class="min-w-0 flex-1 bg-transparent text-foreground outline-none"
                @keydown.enter.prevent="visibleAmendCandidates.length && pickAmend(visibleAmendCandidates[0])"
                @keydown.home.stop
                @keydown.end.stop
              />
            </label>
            <div class="max-h-[140px] overflow-y-auto" role="group" :aria-label="t('commit.amendTargetTip')">
              <button type="button" class="block h-7 w-full truncate rounded px-2 text-left font-semibold hover:bg-accent focus-visible:bg-accent" @click="pickAmend()">
                {{ t('commit.amendLast') }}
              </button>
              <button
                v-for="candidate in visibleAmendCandidates"
                :key="candidate.target.oid"
                type="button"
                class="block h-7 w-full truncate rounded px-2 text-left hover:bg-accent focus-visible:bg-accent"
                :class="{ 'bg-accent': candidate.target.oid === commit.earlierAmend?.target.oid }"
                :title="`${candidate.target.oid.slice(0, 7)} ${candidate.subject}`"
                @click="pickAmend(candidate)"
              >{{ candidate.subject || candidate.target.oid.slice(0, 7) }}</button>
            </div>
            <div v-if="amendListStatus !== 'ready' || !visibleAmendCandidates.length" class="px-2 py-1 text-muted-foreground" role="status">
              {{ t(amendListStatus === 'loading' ? 'commit.amendLoading' : amendListStatus === 'error' ? 'commit.amendListFailed' : 'commit.amendNoMatches') }}
            </div>
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>
      <PopoverRoot v-model:open="historyOpen">
        <PopoverTrigger as-child>
          <Button
            size="icon"
            variant="ghost"
            class="size-7 shrink-0"
            :disabled="modeBusy || !commit.messageHistory.length"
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
            :aria-label="t('commit.messageHistory')"
            class="z-[70] max-h-[calc(7*32px+8px)] min-w-48 max-w-[min(36rem,calc(100vw-16px))] overflow-y-auto rounded-md border bg-popover p-1 text-xs text-popover-foreground shadow-lg outline-none"
            data-commit-message-history-list
            @keydown="navigateHistory"
          >
            <button
              v-for="(message, index) in commit.messageHistory"
              :key="index"
              type="button"
              class="block h-8 w-full truncate rounded px-2 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
              :title="message"
              @click="restoreMessage(message)"
            >
              {{ message.replace(/\r\n?|\n/g, " ⏎ ") }}
            </button>
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>
      <span class="flex-1" />
      <span
        v-if="messageOptions.limitSubject && subjectLength > subjectLimit"
        class="shrink-0 text-[11px] text-amber-600 dark:text-amber-400"
        :title="t('commit.subjectLength')"
        >{{ subjectLength }}/{{ subjectLimit }}</span
      >
      <CommitChangeSummary :files="includedFiles" />
    </div>
    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div v-if="commit.amendLoading" role="status" class="shrink-0 px-2 py-1.5 text-xs text-muted-foreground">
        {{ t("commit.amendLoading") }}
      </div>
      <div
        v-else-if="commit.amendError"
        role="alert"
        class="flex shrink-0 items-center gap-2 px-2 py-1.5 text-xs"
      >
        <span class="min-w-0 break-words text-destructive">
          {{ t("commit.amendLoadFailed") }} {{ commit.amendError }}
        </span>
        <Button size="sm" variant="outline" :disabled="modeBusy" @click="commit.setAmend(true)">
          {{ t("commit.amendRetry") }}
        </Button>
      </div>
      <CommitMessageField
        ref="messageField"
        v-model="commit.message"
        :placeholder="t('commit.messagePlaceholder')"
        :ariaLabel="t('commit.messagePlaceholder')"
        :margin="marginColumn"
        :wrap-column="wrapColumn"
        @submit="
          (push) => {
            if (!submitDisabled) void submit(push);
          }
        "
      />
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
        class="shrink-0 rounded text-primary hover:underline focus-visible:outline-ring"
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
        class="shrink-0 rounded text-primary hover:underline focus-visible:outline-ring"
        @click="messageField?.reformatBody(messageOptions.bodyLimit)"
      >
        {{ t("commit.reformatBody") }}
      </button>
    </div>
    <div class="commit-actions flex min-w-0 shrink-0 items-center gap-1.5 px-2 py-2" data-commit-actions>
      <button
        type="button"
        class="inline-flex h-7 min-w-min items-center justify-center rounded bg-[#2f64ce] px-2 text-center text-xs leading-none font-medium text-white transition-colors hover:bg-[#2858bd] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45"
        :disabled="submitDisabled"
        :title="submitLabel"
        @click="submit()"
      >
        {{ submitLabel }}
      </button>
      <Button
        size="sm"
        variant="outline"
        class="commit-push h-7 min-w-0 border-border bg-background px-2 text-xs transition-colors hover:bg-accent"
        :class="{ 'commit-push-extended': commit.amend || commitsAll }"
        data-commit-push
        :disabled="submitDisabled"
        :aria-label="pushLabel"
        :title="pushLabel"
        @click="submit(true)"
      >
        <Upload class="commit-push-icon size-4" aria-hidden="true" />
        <span class="commit-push-label min-w-0 truncate">{{ pushLabel }}</span>
      </Button>
      <PopoverRoot v-model:open="optionsOpen">
        <PopoverTrigger as-child>
          <Button
            size="icon"
            variant="ghost"
            class="ml-auto size-7 shrink-0"
            :disabled="modeBusy"
            :aria-label="t('commit.options')"
            :title="t('commit.options')"
          >
            <Settings class="size-4" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent
            side="top"
            align="start"
            :side-offset="5"
            :aria-label="t('commit.options')"
            class="z-[70] grid w-80 max-w-[calc(100vw-16px)] gap-3 rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-lg outline-none"
            @open-auto-focus.prevent
          >
            <fieldset class="grid gap-2" :disabled="modeBusy">
              <legend class="mb-2 font-semibold">Git</legend>
              <label class="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-2">
                {{ t("commit.author") }}
                <input
                  v-model="commit.author"
                  :placeholder="commit.amend ? t('commit.keepAuthor') : 'Name <email@example.com>'"
                  class="w-full rounded-md border bg-background px-2 py-1 outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
              </label>
              <label
                class="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-2"
                :title="commit.amend ? t('commit.keepAuthorDate') : undefined"
              >
                {{ t("commit.authorDate") }}
                <input
                  v-model="commit.authorDate"
                  type="datetime-local"
                  class="w-full rounded-md border bg-background px-2 py-1 outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
              </label>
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
            </fieldset>
            <fieldset class="grid gap-2 border-t pt-2" :disabled="modeBusy">
              <legend class="pr-2 font-semibold">
                {{ t("commit.commitChecks") }}
              </legend>
              <label class="flex items-center gap-2">
                <input v-model="commit.runHooks" type="checkbox" class="accent-foreground" />
                {{ t("commit.runHooks") }}
              </label>
              <label class="flex items-center gap-2">
                <input v-model="commit.checkWhitespace" type="checkbox" class="accent-foreground" />
                {{ t("commit.checkWhitespace") }}
              </label>
            </fieldset>
            <button
              type="button"
              class="w-fit rounded text-primary hover:underline focus-visible:outline-ring"
              :disabled="modeBusy"
              @click="runChecks"
            >
              {{ t("commit.runChecks") }}
            </button>
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>
    </div>
  </div>
</template>

<style scoped>
.commit-actions {
  container-type: inline-size;
}
.commit-push {
  flex: var(--commit-push-flex, 0 1 auto);
  width: var(--commit-push-width, auto);
  padding-inline: var(--commit-push-padding, 8px);
}
.commit-push-icon {
  display: var(--commit-push-icon, none);
}
.commit-push-label {
  display: var(--commit-push-label, block);
}
/* Keep a single 28px row. Longer Amend/Commit All labels need more room. */
@container (max-width: 214px) {
  .commit-push {
    --commit-push-flex: none;
    --commit-push-width: 28px;
    --commit-push-padding: 0;
    --commit-push-icon: block;
    --commit-push-label: none;
  }
}
@container (max-width: 256px) {
  .commit-push-extended {
    --commit-push-flex: none;
    --commit-push-width: 28px;
    --commit-push-padding: 0;
    --commit-push-icon: block;
    --commit-push-label: none;
  }
}
</style>
