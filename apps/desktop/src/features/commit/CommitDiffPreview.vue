<script setup lang="ts">
import { computed, shallowRef, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { ExternalLink } from "@lucide/vue";
import CodeMirrorDiff from "@/features/diff/CodeMirrorDiff.vue";
import { useChangesStore } from "@/stores/changesStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { getBackend, type DiffFileResult } from "@/lib/backend";
import { formatErrorMessage } from "@/lib/errors";
import { changeComparison, openChangeDiff } from "./openChangeDiff";

const { t } = useI18n();
const changes = useChangesStore();
const workspace = useWorkspaceStore();
const selection = computed(() => {
  const section = changes.selectedSection;
  const filePath = changes.selectedPaths.length === 1 ? changes.selectedPaths[0] : null;
  if (!section || !filePath || !changes.pathsForSection(section).includes(filePath)) return null;
  return { section, filePath };
});
const result = shallowRef<DiffFileResult | null>(null);
const loading = ref(false);
const error = ref("");
let version = 0;
const paintKey = ref("0");
watch(
  [
    selection,
    () => workspace.repoId,
    () => workspace.repoPath,
    () => workspace.navigationToken(),
    () => changes.snapshot?.files,
  ],
  ([selected, repoId, path], _, onCleanup) => {
    result.value = null;
    error.value = "";
    loading.value = false;
    if (!selected || !repoId || !path) return;
    const { filePath, section } = selected;
    const { left, right, leftPath } = changeComparison(filePath, section);
    let active = true;
    // Keyboard navigation shouldn't fire one Git read for every intermediate row.
    const timer = setTimeout(async () => {
      try {
        const backend = getBackend();
        const options = {
          repoId,
          path,
          filePath,
          ignoreWhitespace: "none" as const,
          includeTexts: false,
        };
        const diff = leftPath
          ? await backend.diffFileAt({
              ...options,
              leftRev: left.toUpperCase(),
              rightRev: right.toUpperCase(),
              leftPath,
            })
          : await backend.diffFile({ ...options, left, right });
        if (active) {
          result.value = diff;
          paintKey.value = String(++version);
        }
      } catch (e) {
        if (active) error.value = formatErrorMessage(e);
      } finally {
        if (active) loading.value = false;
      }
    }, 60);
    loading.value = true;
    onCleanup(() => {
      active = false;
      clearTimeout(timer);
    });
  },
  { immediate: true },
);
</script>

<template>
  <div class="flex h-full min-h-0 min-w-0 flex-col bg-background" data-commit-diff-preview>
    <div v-if="selection" class="flex h-8 shrink-0 items-center gap-1 border-b px-2">
      <span class="min-w-0 flex-1 truncate text-xs" :title="selection.filePath">{{
        selection.filePath
      }}</span>
      <button
        type="button"
        class="grid size-6 shrink-0 place-items-center rounded hover:bg-accent"
        :aria-label="t('actions.showDiff')"
        @click="openChangeDiff(selection.filePath, selection.section)"
      >
        <ExternalLink class="size-3.5" aria-hidden="true" />
      </button>
    </div>
    <CodeMirrorDiff
      v-if="result?.hunks?.length"
      class="min-h-0 flex-1"
      side="unified"
      unified
      text=""
      :hunks="result.hunks"
      :paint-key="paintKey"
      :file-path="selection?.filePath"
    />
    <p
      v-else
      class="m-auto p-3 text-center text-xs text-muted-foreground"
      :role="error ? 'alert' : 'status'"
    >
      {{
        error ||
        (loading
          ? t("common.loading")
          : selection
            ? result?.binary
              ? t("diff.binary")
              : result?.tooLarge
                ? t("diff.tooLarge")
                : t("diff.noDifferences")
            : t("commitTw.selectFileToPreview"))
      }}
    </p>
  </div>
</template>
