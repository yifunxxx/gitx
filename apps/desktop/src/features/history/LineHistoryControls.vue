<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Copy, History, ListTree, LoaderCircle, RefreshCw } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import { toast } from "@/composables/useToast";
import { writeClipboardText } from "@/lib/clipboard";
import { formatErrorMessage } from "@/lib/errors";
import { getBackend } from "@/lib/backend";
import type { HistoryTab } from "@/stores/historyStore";
import { lineLabel, LOCAL_LINE, type LineHistory } from "@/stores/lineHistory";
import { useLayoutStore } from "@/stores/layoutStore";
import { useLogStore } from "@/stores/logStore";

const props = defineProps<{ tab: HistoryTab; line: LineHistory }>();
const emit = defineEmits<{ reload: [event: MouseEvent] }>();
const { t } = useI18n();
const menu = ref<{ x: number; y: number; sha: string } | null>(null);
const selected = computed(() =>
  props.tab.selectedSha === LOCAL_LINE ? null : props.tab.selectedSha,
);
const cancelling = ref<string | null>(null);
watch(
  () => [props.tab, selected.value],
  () => {
    menu.value = null;
  },
  { flush: "sync" },
);

function openMenu(x: number, y: number, sha: string) {
  if (props.line.patches.has(sha) && sha !== LOCAL_LINE) menu.value = { x, y, sha };
}
function showLog(sha = selected.value) {
  menu.value = null;
  if (!sha || sha === LOCAL_LINE || !props.line.patches.has(sha)) return;
  const layout = useLayoutStore();
  layout.showTool("git");
  layout.activeBottomTab = "log";
  useLogStore().annotationTarget = { sha };
}
async function copy(sha = selected.value) {
  menu.value = null;
  if (!sha || sha === LOCAL_LINE || !props.line.patches.has(sha)) return;
  try {
    await writeClipboardText(sha);
    toast({ title: t("log.copiedRevision") });
  } catch (error) {
    toast({ title: t("editor.clipboardFailed.copy"), description: formatErrorMessage(error) });
  }
}
async function cancel() {
  const id = props.line.jobId;
  if (!id || cancelling.value === id) return;
  cancelling.value = id;
  try {
    await getBackend().jobCancel(id);
  } catch (error) {
    if (props.line.jobId === id) toast({ title: formatErrorMessage(error) });
  } finally {
    if (cancelling.value === id) cancelling.value = null;
  }
}
defineExpose({ openMenu, showLog });
</script>

<template>
  <div
    data-line-history-bar
    class="flex h-8 shrink-0 items-center gap-1 border-b bg-dbx-chrome px-2 text-xs"
  >
    <History class="size-3.5 shrink-0 text-muted-foreground" />
    <span class="min-w-0 truncate font-medium" :title="tab.filePath">{{ tab.filePath }}</span>
    <span class="shrink-0 tabular-nums" :title="t('lineHistory.snapshot')">
      {{ t("lineHistory.range", { lines: lineLabel(line.snapshot) }) }}
    </span>
    <span v-if="!tab.loading" class="min-w-0 truncate text-muted-foreground" role="status">
      {{ t("lineHistory.count", { count: tab.nextOffset + (tab.truncated ? "+" : "") }) }}
    </span>
    <span class="flex-1" />
    <Button
      v-if="tab.loading"
      size="xs"
      variant="ghost"
      :disabled="!line.jobId || cancelling === line.jobId"
      @click="cancel"
    >
      <LoaderCircle class="size-3.5 animate-spin motion-reduce:animate-none" />
      {{ t("common.cancel") }}
    </Button>
    <Button
      v-else
      size="xs"
      variant="ghost"
      :aria-label="t('history.refresh')"
      :title="t('lineHistory.snapshot')"
      @click="emit('reload', $event)"
    >
      <RefreshCw class="size-3.5" />
    </Button>
    <Button
      size="xs"
      variant="ghost"
      :disabled="!selected"
      :aria-label="t('log.copyRevision')"
      :title="t('log.copyRevision')"
      @click="copy()"
    >
      <Copy class="size-3.5" />
    </Button>
    <Button
      size="xs"
      variant="ghost"
      :disabled="!selected"
      :aria-label="t('blame.showLog')"
      :title="t('blame.showLog')"
      @click="showLog()"
    >
      <ListTree class="size-3.5" />
    </Button>
    <ContextMenuSurface
      :open="!!menu"
      :anchor-x="menu?.x ?? 0"
      :anchor-y="menu?.y ?? 0"
      :width="222"
      :estimated-height="76"
      :label="t('lineHistory.actions')"
      @close="menu = null"
    >
      <div v-if="menu">
        <button type="button" role="menuitem" @click="showLog(menu.sha)">
          <ListTree />{{ t("blame.showLog") }}
        </button>
        <button type="button" role="menuitem" @click="copy(menu.sha)">
          <Copy />{{ t("log.copyRevision") }}
        </button>
      </div>
    </ContextMenuSurface>
  </div>
</template>
