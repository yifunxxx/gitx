<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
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
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import { useHistoryStore } from "@/stores/historyStore";
import { writeClipboardText } from "@/lib/clipboard";
import { toast } from "@/composables/useToast";
import { formatErrorMessage } from "@/lib/errors";
import { cancellableWait } from "@/lib/cancellableWait";

const props = defineProps<{ tabId: string }>();
const compare = useCompareStore();
const { t } = useI18n();
const tab = computed(() => compare.tabs.find((t) => t.id === props.tabId));
const root = ref<HTMLElement | null>(null);
let disposed = false;
let cancelCopyWait: (() => void) | undefined;
function cancelPendingCopy() {
  cancelCopyWait?.();
  cancelCopyWait = undefined;
}
onBeforeUnmount(() => {
  disposed = true;
  cancelPendingCopy();
});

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

type FileListSource = NonNullable<typeof fileList.value>;
function resolveFile(source: FileListSource, file: ChangedFile) {
  // Loading, direction changes and tab replacement invalidate the rendered
  // source before Vue removes its rows. Never retarget a queued event.
  if (disposed || fileList.value !== source) return;
  // PathTreeList copies entries to add directory metadata.
  return source.files.find(
    (item) =>
      item.path === file.path &&
      (item.origPath ?? null) === (file.origPath ?? null) &&
      item.status === file.status,
  );
}

function openCompareFile(source: FileListSource, file: ChangedFile) {
  closeFileMenu();
  const current = resolveFile(source, file);
  if (current) void compare.openFile(source.tab, current.path, current.origPath);
}

type FileMenu = { id: number; source: FileListSource; file: ChangedFile; x: number; y: number };
const fileMenu = shallowRef<FileMenu | null>(null);
let menuSerial = 0;
function closeFileMenu() {
  fileMenu.value = null;
}
watch(
  fileList,
  () => {
    closeFileMenu();
    cancelPendingCopy();
  },
  { flush: "sync" },
);
function openFileMenu(
  source: FileListSource,
  payload: { file: ChangedFile; x: number; y: number },
) {
  closeFileMenu();
  const file = resolveFile(source, payload.file);
  if (file)
    fileMenu.value = { id: ++menuSerial, source, file: { ...file }, x: payload.x, y: payload.y };
}
function menuReturnFocus(menu: FileMenu) {
  if (!resolveFile(menu.source, menu.file)) return null;
  // Virtual rows may be recycled while the menu is open. Resolve the logical
  // file again instead of retaining a DOM element for a different file.
  return (
    [...(root.value?.querySelectorAll<HTMLElement>("[data-path-tree-file]") ?? [])].find(
      (row) => row.dataset.pathTreeFile === menu.file.path,
    ) ?? null
  );
}
async function runFileMenu(menu: FileMenu, action: "diff" | "history" | "copy") {
  if (fileMenu.value !== menu) return;
  const current = resolveFile(menu.source, menu.file);
  closeFileMenu();
  if (!current) return;
  let copyCancel: (() => void) | undefined;
  try {
    if (action === "diff") await compare.openFile(menu.source.tab, current.path, current.origPath);
    else if (action === "history") await useHistoryStore().openFileHistory(current.path);
    else {
      cancelPendingCopy();
      const wait = cancellableWait(writeClipboardText(current.path));
      cancelCopyWait = copyCancel = wait.cancel;
      const result = await wait.result;
      if (result.cancelled) return;
      if (resolveFile(menu.source, menu.file)) toast({ title: t("commitTw.copiedPath") });
    }
  } catch (error) {
    if (resolveFile(menu.source, menu.file))
      toast({ title: t("log.failed"), description: formatErrorMessage(error) });
  } finally {
    if (cancelCopyWait === copyCancel) cancelCopyWait = undefined;
  }
}
</script>

<template>
  <div v-if="tab" ref="root" class="flex h-full min-h-0 flex-col">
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
          :disabled="tab.fileListState !== 'ready' || tab.combinedLoading"
          :aria-busy="tab.combinedLoading"
          @click="compare.showCombined(tab)"
        >
          <Loader2 v-if="tab.combinedLoading" class="h-3 w-3 motion-safe:animate-spin" aria-hidden="true" />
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
    <div v-if="tab.loading" role="status" class="p-4 text-xs text-muted-foreground">
      {{ t("common.loading") }}
    </div>
    <div v-else-if="tab.combinedLoading" role="status" class="p-4 text-xs text-muted-foreground">
      {{ t("history.loadingCombined") }}
    </div>
    <div v-else-if="tab.error" role="alert" class="p-4 text-xs text-destructive">{{ tab.error }}</div>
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
            :selected-path="fileMenu?.source === source ? fileMenu.file.path : null"
            :status-class="(f: ChangedFile) => statusClass(mapStatus(f.status))"
            :empty-text="t('history.noFileDifferences')"
            @select="(file) => openCompareFile(source, file)"
            @open="(file) => openCompareFile(source, file)"
            @context="(payload) => openFileMenu(source, payload)"
          />
        </div>
      </Pane>
      <Pane v-if="tab.combined" :size="tab.mode === 'refs' ? 36 : 60">
        <div data-diff-scrollport class="h-full overflow-auto">
          <p
            v-if="tab.combined.totalFiles > tab.combined.files.length"
            role="status"
            class="border-b px-2 py-2 text-xs text-muted-foreground"
          >
            {{
              t("history.combinedPreviewLimit", {
                shown: tab.combined.files.length,
                total: tab.combined.totalFiles,
              })
            }}
          </p>
          <div v-for="f in tab.combined.files" :key="f.path" class="border-b">
            <div class="sticky top-0 bg-muted/80 px-2 py-1 text-[11px] font-medium">
              {{ f.path }}
            </div>
            <div v-if="f.binary" class="px-2 py-1 text-[11px] text-muted-foreground">
              {{ t("history.binaryDiff") }}
            </div>
            <div v-else-if="f.tooLarge" class="px-2 py-1 text-[11px] text-muted-foreground">
              {{ t("diff.tooLarge") }}
            </div>
            <ViewportDiff v-else-if="f.hunks.length" :hunks="f.hunks" />
          </div>
        </div>
      </Pane>
    </Splitpanes>
    <ContextMenuSurface
      v-for="menu in fileMenu ? [fileMenu] : []"
      :key="menu.id"
      :open="true"
      :anchor-x="menu.x"
      :anchor-y="menu.y"
      :estimated-height="112"
      :label="menu.file.path"
      :resolve-return-focus="() => menuReturnFocus(menu)"
      @close="closeFileMenu"
    >
      <button
        type="button"
        role="menuitem"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        @click="runFileMenu(menu, 'diff')"
      >
        {{ t("actions.showDiff") }}
      </button>
      <button
        type="button"
        role="menuitem"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        @click="runFileMenu(menu, 'history')"
      >
        {{ t("history.showHistory") }}
      </button>
      <button
        type="button"
        role="menuitem"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        @click="runFileMenu(menu, 'copy')"
      >
        {{ t("commitTw.copyRelativePath") }}
      </button>
    </ContextMenuSurface>
  </div>
</template>
