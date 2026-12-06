<script setup lang="ts" generic="T extends PathTreeFileMeta">
import { computed, ref } from "vue";
import { ChevronDown, ChevronRight } from "@lucide/vue";
import {
  buildPathTree,
  flattenPathTree,
  type FlatTreeRow,
  type PathTreeFileMeta,
  type PathTreeNode,
} from "@/lib/path-tree/buildPathTree";
import FileTypeIcon from "./FileTypeIcon.vue";
import VirtualList from "@/components/common/VirtualList.vue";
import { markContextHandled } from "@/lib/contextMenu";
import { useI18n } from "vue-i18n";

const { t } = useI18n();

const props = withDefaults(
  defineProps<{
    files: T[];
    /** Directory tree vs flat full paths (Log Changed Files / Compare). */
    mode?: "tree" | "flat";
    /** Status/color class for a file row. */
    statusClass?: (file: T) => string;
    selectedPath?: string | null;
    emptyText?: string;
  }>(),
  {
    mode: "tree",
    statusClass: () => "text-foreground",
    selectedPath: null,
    emptyText: undefined,
  },
);

const resolvedEmpty = computed(() => props.emptyText ?? t("empty.noFiles"));

const emit = defineEmits<{
  select: [file: T];
  open: [file: T];
  context: [payload: { file: T; x: number; y: number }];
}>();

const ROW_H = 22;
/** Explicit expand/collapse overrides; default = expanded. */
const expanded = ref<Set<string>>(new Set());

const tree = computed(() => (props.mode === "flat" ? [] : buildPathTree(props.files)));
const rows = computed((): FlatTreeRow<T>[] => {
  if (props.mode === "flat") {
    return [...props.files]
      .sort((a, b) => a.path.localeCompare(b.path))
      .map((file) => {
        const name = file.path.replace(/\\/g, "/");
        const node: PathTreeNode<T> = {
          id: file.path,
          name,
          kind: file.directoryLeaf ? "folder" : "file",
          depth: 0,
          file,
        };
        return { node, expanded: false };
      });
  }
  return flattenPathTree(tree.value, expanded.value, true);
});

function toggleFolder(node: PathTreeNode<T>) {
  const next = new Set(expanded.value);
  const currentlyOpen = next.has(`!${node.id}`) ? false : next.has(node.id) ? true : true;
  if (currentlyOpen) {
    next.delete(node.id);
    next.add(`!${node.id}`);
  } else {
    next.delete(`!${node.id}`);
    next.add(node.id);
  }
  expanded.value = next;
}

function onRowClick(node: PathTreeNode<T>, event: MouseEvent) {
  if (node.kind === "folder" && node.children?.length) {
    if (event.detail < 2) toggleFolder(node);
    return;
  }
  if (node.file) emit("select", node.file);
}

function onRowDblClick(node: PathTreeNode<T>) {
  if (node.file) emit("open", node.file);
}

function onRowKeydown(node: PathTreeNode<T>, event: KeyboardEvent) {
  // The disclosure button already handles Enter/Space through its native click.
  if (event.target !== event.currentTarget) return;
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    ((event.key === "ContextMenu" && !event.shiftKey) || (event.key === "F10" && event.shiftKey))
  ) {
    if (!node.file) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    const row = event.currentTarget as HTMLElement;
    const rect = row.getBoundingClientRect();
    emit("context", { file: node.file, x: rect.left + Math.min(24, rect.width), y: rect.bottom });
    return;
  }
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  if (node.kind === "folder" && node.children?.length) toggleFolder(node);
  else if (node.file) {
    if (event.key === "Enter") emit("open", node.file);
    else emit("select", node.file);
  }
}

function onContext(node: PathTreeNode<T>, e: MouseEvent) {
  if (!node.file) return;
  markContextHandled(e);
  // Context selection belongs to the consumer. Its ordinary select handler
  // may immediately open a diff and unmount the menu's source view.
  emit("context", { file: node.file, x: e.clientX, y: e.clientY });
}

function labelFor(node: PathTreeNode<T>) {
  if (node.file?.origPath) {
    const from = node.file.origPath.replace(/\\/g, "/").split("/").pop();
    return `${from} → ${node.name}`;
  }
  return node.name;
}
</script>

<template>
  <div v-if="!files.length" class="min-h-0 flex-1 px-3 py-4 text-xs text-muted-foreground">
    {{ resolvedEmpty }}
  </div>
  <VirtualList
    v-else
    class="text-[12.5px]"
    :items="rows"
    :item-height="ROW_H"
    :overscan="16"
    :get-key="(row) => `${row.node.kind}:${row.node.id}`"
    recycle-keys
  >
    <template #default="{ item: row }">
      <div
        class="flex h-[22px] cursor-pointer select-none items-center gap-0.5 pr-2 hover:bg-accent/50 focus-visible:outline focus-visible:outline-ring"
        :class="selectedPath && row.node.file?.path === selectedPath ? 'bg-accent' : ''"
        :style="{ paddingLeft: `${8 + row.node.depth * 12}px` }"
        tabindex="0"
        :data-path-tree-file="row.node.file?.path"
        @keydown="onRowKeydown(row.node, $event)"
        @click="onRowClick(row.node, $event)"
        @dblclick="onRowDblClick(row.node)"
        @contextmenu="onContext(row.node, $event)"
      >
        <button
          v-if="row.node.kind === 'folder' && row.node.children?.length"
          type="button"
          class="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center text-muted-foreground"
          :aria-label="
            t(row.expanded ? 'pathTree.collapse' : 'pathTree.expand', { name: row.node.name })
          "
          :aria-expanded="row.expanded"
          @click.stop="onRowClick(row.node, $event)"
          @dblclick.stop
        >
          <ChevronDown v-if="row.expanded" class="h-3 w-3" />
          <ChevronRight v-else class="h-3 w-3" />
        </button>
        <span v-else class="inline-block h-4 w-4 shrink-0" />
        <FileTypeIcon :name="row.node.name" :kind="row.node.kind" :expanded="row.expanded" />
        <span
          class="min-w-0 truncate"
          :class="row.node.file ? statusClass(row.node.file) : 'text-foreground'"
        >
          {{ labelFor(row.node) }}
        </span>
      </div>
    </template>
  </VirtualList>
</template>
