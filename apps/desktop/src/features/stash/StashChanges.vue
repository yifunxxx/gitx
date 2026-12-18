<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Check, Diff, GitCompareArrows } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { getBackend, type ChangedFile } from "@/lib/backend";
import { formatErrorMessage } from "@/lib/errors";
import PathTreeList from "@/components/files/PathTreeList.vue";
import { useRepositoryAction } from "@/composables/useRepositoryAction";
import { useStashShelfStore } from "@/stores/stashShelfStore";
import { useDiffStore } from "@/stores/diffStore";
import { statusClass } from "@/features/commit/statusColor";

const props = defineProps<{ sha: string; refresh: number }>();
const { t } = useI18n();
const capture = useRepositoryAction();
const stash = useStashShelfStore();
const files = ref<ChangedFile[]>([]);
const untracked = ref<ChangedFile[]>([]);
const untrackedRevision = ref<string>();
const selected = ref<{ file: ChangedFile; untracked: boolean }>();
const loading = ref(false);
const error = ref("");
const currentFile = computed(() => selected.value ?? (files.value[0] ? { file: files.value[0], untracked: false }
  : untracked.value[0] ? { file: untracked.value[0], untracked: true } : undefined));

watch(() => [props.sha, props.refresh] as const, async ([sha], _previous, onCleanup) => {
  const source = capture();
  let expired = false;
  onCleanup(() => { expired = true; });
  const current = () => !expired && source.current();
  files.value = [];
  untracked.value = [];
  untrackedRevision.value = undefined;
  selected.value = undefined;
  error.value = "";
  loading.value = !!source.path;
  if (!source.path || !current()) return;
  const path = source.path;
  try {
    const git = getBackend();
    const [tracked, details] = await Promise.all([git.logChangedFiles({ path, sha }), git.logCommitDetails({ path, sha })]);
    if (!current()) return;
    const thirdParent = details.parents[2];
    const additional = thirdParent ? await git.logChangedFiles({ path, sha: thirdParent }) : [];
    if (!current()) return;
    files.value = tracked;
    untracked.value = additional;
    untrackedRevision.value = thirdParent;
  } catch (cause) {
    if (current()) error.value = formatErrorMessage(cause);
  } finally {
    if (current()) loading.value = false;
  }
}, { immediate: true });

function applySelected() {
  const item = selected.value;
  if (!item || stash.busy || !capture().current()) return;
  void stash.applyStashFile(props.sha, item.file.path, item.untracked);
}

function color(file: ChangedFile) {
  const kind = file.status[0];
  return statusClass(kind === "A" ? "added" : kind === "D" ? "deleted" : kind === "R" ? "renamed" : kind === "C" ? "copied" : "modified");
}
function open(item = currentFile.value, local = false) {
  if (!item || !capture().current()) return;
  const { path, origPath } = item.file;
  const right = item.untracked ? untrackedRevision.value : props.sha;
  if (!right) return;
  const left = local ? "WORKTREE" : item.untracked ? "EMPTY" : `${props.sha}^1`;
  void useDiffStore().openRevDiff(path, left, right, local ? undefined : origPath ?? undefined);
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden" data-stash-files>
    <div role="toolbar" :aria-label="t('log.changedFiles')" class="flex h-8 shrink-0 items-center gap-1 border-b px-2">
      <button type="button" class="flex size-6 items-center justify-center rounded hover:bg-accent disabled:opacity-40" :title="t('actions.showDiff')" :aria-label="t('actions.showDiff')" :disabled="!currentFile" @click="open()"><Diff class="size-4" /></button>
      <button type="button" class="flex size-6 items-center justify-center rounded hover:bg-accent disabled:opacity-40" :title="t('stash.compareLocal')" :aria-label="t('stash.compareLocal')" :disabled="!currentFile" @click="open(currentFile, true)"><GitCompareArrows class="size-4" /></button>
      <button type="button" class="flex size-6 items-center justify-center rounded hover:bg-accent disabled:opacity-40" :title="t('stash.applySelected')" :aria-label="t('stash.applySelected')" :disabled="!selected || stash.busy" @click="applySelected"><Check class="size-4" /></button>
      <span class="ml-auto text-muted-foreground">{{ files.length + untracked.length }}</span>
    </div>
    <div v-if="loading" class="px-2 py-1 text-muted-foreground" role="status">{{ t('common.loading') }}</div>
    <div v-else-if="error" class="px-2 py-1 text-destructive" role="alert">{{ error }}</div>
    <div v-else class="flex min-h-0 flex-1 flex-col overflow-auto">
      <PathTreeList v-if="files.length || !untracked.length" vcs-style :files="files" :status-class="color" :selected-path="selected?.untracked === false ? selected.file.path : null" :class="untracked.length ? 'max-h-1/2 min-h-12 flex-1' : 'min-h-0 flex-1'" @select="(file) => selected = { file, untracked: false }" @open="(file) => open({ file, untracked: false })" />
      <template v-if="untracked.length">
        <div class="shrink-0 px-2 py-1 text-muted-foreground">{{ t('stash.untrackedFiles') }} <span class="ml-1">{{ untracked.length }}</span></div>
        <PathTreeList vcs-style :files="untracked" :status-class="color" :selected-path="selected?.untracked ? selected.file.path : null" class="min-h-12 flex-1" @select="(file) => selected = { file, untracked: true }" @open="(file) => open({ file, untracked: true })" />
      </template>
    </div>
  </div>
</template>
