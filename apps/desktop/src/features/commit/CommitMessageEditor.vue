<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { PopoverRoot, PopoverTrigger, PopoverPortal, PopoverContent } from "reka-ui";
import { History, Settings } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useChangesStore } from "@/stores/changesStore";
import { useCommitStore } from "@/stores/commitStore";
import { useLogStore } from "@/stores/logStore";
import { useRewriteStore } from "@/stores/rewriteStore";
import { Button } from "@/components/ui/button";
import CommitChangeSummary from "./CommitChangeSummary.vue";
import CommitMessageField from "./CommitMessageField.vue";
import { Tip } from "@/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/composables/useToast";
import { formatErrorMessage } from "@/lib/errors";
import { openDialog } from "@/composables/useDialog";
import { useRepositoryAction } from "@/composables/useRepositoryAction";

const { t } = useI18n();
const commit = useCommitStore();
const changes = useChangesStore();
const optionsOpen = ref(false);
const historyOpen = ref(false);
const messageField = ref<InstanceType<typeof CommitMessageField> | null>(null);
const submitting = ref(false);
const subjectLimit = 72;
const subjectLength = computed(() => (commit.message.split(/\r?\n/, 1)[0] ?? "").length);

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
const log = useLogStore();
const rewrite = useRewriteStore();
const amendTarget = ref("HEAD");
const choosingTarget = ref(false);
const captureOperation = useRepositoryAction(() => {
  amendTarget.value = "HEAD";
  choosingTarget.value = false;
  optionsOpen.value = false;
  historyOpen.value = false;
});
const modeBusy = computed(
  () => commit.committing || rewrite.busy || choosingTarget.value || submitting.value,
);
const submitDisabled = computed(
  () => modeBusy.value || commit.amendLoading || !!commit.amendError || !commit.message.trim(),
);

const amendOptions = computed(() => [
  { value: "HEAD", label: "HEAD" },
  ...log.commits.slice(0, 12).map((c) => ({
    value: c.sha,
    label: `${c.sha.slice(0, 7)} ${c.subject.slice(0, 32)}`,
  })),
]);

async function onAmendChange(e: Event) {
  if (modeBusy.value) return;
  const checked = (e.target as HTMLInputElement).checked;
  if (!checked) amendTarget.value = "HEAD";
  await commit.setAmend(checked);
}

async function onAmendTargetChange(value: string) {
  if (modeBusy.value || commit.amendLoading || commit.amendError) return;
  const source = captureOperation();
  if (!source.current()) return;
  amendTarget.value = value;
  if (value === "HEAD" || !value) {
    await commit.setAmend(true);
    return;
  }
  choosingTarget.value = true;
  try {
    await commit.setAmend(false);
    if (!source.current()) return;
    // Early commit amend via fixup (#61 / #108).
    const result = await rewrite.fixupInto(value, false);
    if (source.current()) {
      if (result?.outcome === "success") toast({ title: t("commit.fixupOk") });
      amendTarget.value = "HEAD";
    }
  } catch (e: unknown) {
    if (source.current())
      toast({
        title: t("commit.fixupFail"),
        description: formatErrorMessage(e),
      });
  } finally {
    if (source.current()) choosingTarget.value = false;
  }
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
      <!-- Only when Amend is on: pick HEAD (default) or an earlier commit to fixup into. -->
      <Tip v-if="commit.amend" :text="t('commit.amendTargetTip')">
        <label class="flex items-center gap-1.5 text-muted-foreground">
          <span class="shrink-0 whitespace-nowrap">{{ t("commit.amendTarget") }}</span>
          <Select
            :model-value="amendTarget"
            :disabled="modeBusy || commit.amendLoading || !!commit.amendError"
            @update:model-value="(v) => onAmendTargetChange(String(v ?? 'HEAD'))"
          >
            <SelectTrigger class="h-6 w-auto min-w-[4.5rem] max-w-[12rem] text-[11px]">
              <SelectValue :placeholder="'HEAD'" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="opt in amendOptions" :key="opt.value" :value="opt.value">
                {{ opt.label }}
              </SelectItem>
            </SelectContent>
          </Select>
        </label>
      </Tip>
      <span class="flex-1" />
      <span
        v-if="subjectLength > subjectLimit"
        class="shrink-0 text-[11px] text-amber-600 dark:text-amber-400"
        :title="t('commit.subjectLength')"
        >{{ subjectLength }}/{{ subjectLimit }}</span
      >
      <CommitChangeSummary :files="includedFiles" />
    </div>
    <div v-if="commit.amendLoading" role="status" class="px-2 py-1.5 text-xs text-muted-foreground">
      {{ t("commit.amendLoading") }}
    </div>
    <div
      v-else-if="commit.amendError"
      role="alert"
      class="flex items-center gap-2 px-2 py-1.5 text-xs"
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
      @submit="
        (push) => {
          if (!submitDisabled) void submit(push);
        }
      "
    />
    <div class="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-2">
      <button
        type="button"
        class="inline-flex h-7 min-w-[72px] items-center justify-center rounded bg-[#2f64ce] px-3 text-xs font-medium text-white transition-colors hover:bg-[#2858bd] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45"
        :disabled="submitDisabled"
        @click="submit()"
      >
        {{
          commit.amend
            ? t("commit.amendCommitAction")
            : t(commitsAll ? "commit.commitAll" : "actions.commit")
        }}
      </button>
      <Button
        size="sm"
        variant="outline"
        class="min-h-7 border-border bg-background transition-colors hover:bg-accent"
        data-commit-push
        :disabled="submitDisabled"
        @click="submit(true)"
      >
        {{
          commit.amend
            ? t("commit.amendAndPush")
            : t(commitsAll ? "commit.commitAllAndPush" : "actions.commitAndPush")
        }}
      </Button>
      <PopoverRoot v-model:open="optionsOpen">
        <PopoverTrigger as-child>
          <Button
            size="icon"
            variant="ghost"
            class="ml-auto size-7"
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
