<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { Loader2 } from "@lucide/vue";
import { Pane, Splitpanes } from "splitpanes";
import { useCompareStore } from "@/stores/compareStore";
import { Button } from "@/components/ui/button";
import { statusClass } from "@/features/commit/statusColor";
import type { ChangedFile, FileChangeKind } from "@/lib/backend";
import ViewportDiff from "@/features/diff/ViewportDiff.vue";
import VirtualList from "@/components/common/VirtualList.vue";
import PathTreeList from "@/components/files/PathTreeList.vue";

const props = defineProps<{ tabId: string }>();
const compare = useCompareStore();
const { t } = useI18n();
const tab = computed(() => compare.tabs.find((t) => t.id === props.tabId));

function mapStatus(s: string): FileChangeKind {
  switch (s) {
    case "A":
      return "added";
    case "D":
      return "deleted";
    case "R":
      return "renamed";
    case "C":
      return "copied";
    default:
      return "modified";
  }
}

let fileListSerial = 0;
const fileList = computed(() => {
  const current = tab.value;
  if (!current || current.loading || current.combinedLoading || current.error) return null;
  return {
    id: ++fileListSerial,
    tab: current,
    left: current.left,
    right: current.right,
    files: current.files,
  };
});

function openCompareFile(source: NonNullable<typeof fileList.value>, file: ChangedFile) {
  // Loading, direction changes and tab replacement invalidate the rendered
  // source before Vue removes its rows. Never retarget a queued event.
  if (fileList.value !== source) return;
  // PathTreeList copies entries to add directory metadata.
  const current = source.files.find(
    (item) =>
      item.path === file.path &&
      (item.origPath ?? null) === (file.origPath ?? null) &&
      item.status === file.status,
  );
  if (current) void compare.openFile(source.tab, current.path, current.origPath);
}
</script>

<template>
  <div v-if="tab" class="flex h-full min-h-0 flex-col">
    <div
      class="flex min-h-8 shrink-0 flex-wrap items-center gap-2 border-b bg-dbx-chrome px-2 py-1 text-xs"
    >
      <span class="min-w-0 flex-1 truncate font-medium" :title="tab.title">{{ tab.title }}</span>
      <div class="flex max-w-full shrink-0 flex-wrap items-center gap-2">
        <Button size="xs" variant="ghost" @click="compare.swap(tab.id)">{{
          t("branchCompare.swap")
        }}</Button>
        <Button
          size="xs"
          variant="outline"
          :disabled="tab.loading || tab.combinedLoading"
          :aria-busy="tab.combinedLoading"
          @click="compare.showCombined(tab)"
        >
          <Loader2 v-if="tab.combinedLoading" class="h-3 w-3 animate-spin" aria-hidden="true" />
          {{ t("history.showCombined") }}
        </Button>
        <Button size="xs" variant="ghost" @click="compare.reload(tab)">{{
          t("history.refresh")
        }}</Button>
      </div>
      <span
        class="w-full truncate font-mono text-muted-foreground"
        :title="`${tab.left} → ${tab.right}`"
        >{{ tab.left }} → {{ tab.right }}</span
      >
    </div>
    <div v-if="tab.loading" class="p-4 text-xs text-muted-foreground">
      {{ t("common.loading") }}
    </div>
    <div v-else-if="tab.combinedLoading" role="status" class="p-4 text-xs text-muted-foreground">
      {{ t("history.loadingCombined") }}
    </div>
    <div v-else-if="tab.error" class="p-4 text-xs text-destructive">{{ tab.error }}</div>
    <Splitpanes v-else class="min-h-0 flex-1">
      <Pane v-if="tab.mode === 'refs'" :size="36" min-size="20">
        <div class="flex h-full min-h-0 flex-col text-[12px]">
          <div
            class="truncate border-b px-2 py-1 text-[11px] font-medium"
            :title="t('branchCompare.unique', { in: tab.right, notIn: tab.left })"
          >
            {{ t("branchCompare.unique", { in: tab.right, notIn: tab.left }) }}
          </div>
          <VirtualList
            class="min-h-0 flex-1 border-b"
            :items="tab.rightOnly"
            :item-height="24"
            :get-key="(c) => c.sha"
          >
            <template #default="{ item: c }"
              ><div class="flex h-full min-w-0 items-center px-2" :title="c.subject">
                <span class="truncate">{{ c.shortSha }} {{ c.subject }}</span>
              </div></template
            >
            <template #footer
              ><div v-if="!tab.rightOnly.length" class="px-2 py-3 text-muted-foreground">
                {{ t("branchCompare.empty") }}
              </div></template
            >
          </VirtualList>
          <div
            class="truncate border-b px-2 py-1 text-[11px] font-medium"
            :title="t('branchCompare.unique', { in: tab.left, notIn: tab.right })"
          >
            {{ t("branchCompare.unique", { in: tab.left, notIn: tab.right }) }}
          </div>
          <VirtualList
            class="min-h-0 flex-1 border-b"
            :items="tab.leftOnly"
            :item-height="24"
            :get-key="(c) => c.sha"
          >
            <template #default="{ item: c }"
              ><div class="flex h-full min-w-0 items-center px-2" :title="c.subject">
                <span class="truncate">{{ c.shortSha }} {{ c.subject }}</span>
              </div></template
            >
            <template #footer
              ><div v-if="!tab.leftOnly.length" class="px-2 py-3 text-muted-foreground">
                {{ t("branchCompare.empty") }}
              </div></template
            >
          </VirtualList>
        </div>
      </Pane>
      <Pane :size="tab.mode === 'refs' ? 28 : 40" min-size="20">
        <div class="flex h-full min-h-0 flex-col">
          <div class="border-b px-2 py-1 text-[11px] font-medium">{{ t("log.changedFiles") }}</div>
          <PathTreeList
            v-for="source in fileList ? [fileList] : []"
            :key="source.id"
            :files="source.files"
            :status-class="(f: ChangedFile) => statusClass(mapStatus(f.status))"
            :empty-text="t('history.noFileDifferences')"
            @select="(file) => openCompareFile(source, file)"
            @open="(file) => openCompareFile(source, file)"
          />
        </div>
      </Pane>
      <Pane v-if="tab.combined" :size="tab.mode === 'refs' ? 36 : 60">
        <div data-diff-scrollport class="h-full overflow-auto">
          <div v-for="f in tab.combined.files" :key="f.path" class="border-b">
            <div class="sticky top-0 bg-muted/80 px-2 py-1 text-[11px] font-medium">
              {{ f.path }}
            </div>
            <div v-if="f.binary" class="px-2 py-1 text-[11px] text-muted-foreground">
              {{ t("history.binaryDiff") }}
            </div>
            <ViewportDiff v-else-if="f.hunks.length" :hunks="f.hunks" />
          </div>
        </div>
      </Pane>
    </Splitpanes>
  </div>
</template>
