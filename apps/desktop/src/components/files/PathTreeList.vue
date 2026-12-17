<script setup lang="ts" generic="T extends PathTreeFileMeta">
import { computed, nextTick, ref, useId, watch } from "vue";
import { ChevronDown, ChevronRight } from "@lucide/vue";
import {
  buildPathTree,
  flattenPathTree,
  renameOrigin,
  splitDisplayPath,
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
    vcsStyle?: boolean;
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
const root = ref<HTMLElement | null>(null);
const list = ref<{
  el: HTMLElement | null;
  viewportHeight: number;
  isIndexVisible(index: number): boolean;
  scrollToIndex(index: number): void;
} | null>(null);
const treeId = useId();
const rowId = (index: number) => `${treeId}-path-${index}`;
const nodeKey = (node: PathTreeNode<T>) => `${node.kind}:${node.id}`;
const activeKey = ref<string | null>(null);
const focused = ref(false);
/** Explicit expand/collapse overrides; default = expanded. */
const expanded = ref<Map<string, boolean>>(new Map());

const tree = computed(() => (props.mode === "flat" ? [] : buildPathTree(props.files, props.vcsStyle)));
const fileCounts = computed(() => {
  const counts = new Map<string, number>();
  if (!props.vcsStyle) return counts;
  const nodes = tree.value.slice();
  for (const node of nodes) if (node.children) for (const child of node.children) nodes.push(child);
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i]!;
    if (node.children) {
      let count = node.file ? 1 : 0;
      for (const child of node.children) count += counts.get(nodeKey(child)) ?? 1;
      counts.set(nodeKey(node), count);
    }
  }
  return counts;
});
const rows = computed((): FlatTreeRow<T>[] => {
  if (props.mode === "flat") {
    return [...props.files]
      .sort((a, b) => a.path.localeCompare(b.path))
      .map((file) => {
        const name = props.vcsStyle ? splitDisplayPath(file.path).name : file.path.replace(/\\/g, "/");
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

// Explicit hierarchy metadata also describes rows outside the virtual window.
const model = computed(() => {
  const parents: string[] = [];
  const counts = new Map<string | null, number>();
  const items = rows.value.map((row, index) => {
    parents.length = row.node.depth;
    const parent = parents.at(-1) ?? null;
    const key = nodeKey(row.node);
    const position = (counts.get(parent) ?? 0) + 1;
    counts.set(parent, position);
    parents.push(key);
    return { ...row, key, index, parent, position, size: 0 };
  });
  for (const row of items) row.size = counts.get(row.parent)!;
  return { items, byKey: new Map(items.map((row) => [row.key, row])) };
});
const active = computed(() => model.value.byKey.get(activeKey.value ?? ""));
const activeDescendant = computed(() => {
  const row = active.value;
  return row && list.value?.isIndexVisible(row.index) ? rowId(row.index) : undefined;
});
watch(
  () => list.value?.viewportHeight,
  async (height, previous) => {
    const port = list.value?.el;
    const row = active.value;
    if (
      !port ||
      !row ||
      previous === undefined ||
      height === undefined ||
      height >= previous ||
      root.value?.ownerDocument.activeElement !== root.value
    )
      return;
    const top = port.scrollTop;
    const rowTop = row.index * ROW_H;
    // Only follow a row that was visible before the pane shrank. Wheel scrolling
    // away from it is intentional and must not snap back during layout changes.
    if (rowTop >= top + previous || rowTop + ROW_H <= top) return;
    await nextTick();
    if (
      list.value?.el !== port ||
      active.value !== row ||
      port.scrollTop !== top ||
      root.value?.ownerDocument.activeElement !== root.value
    )
      return;
    list.value.scrollToIndex(row.index);
  },
);
watch(
  model,
  (current, previous) => {
    if (current.byKey.has(activeKey.value ?? "")) return;
    const old = previous?.byKey.get(activeKey.value ?? "");
    let parent = old?.parent;
    while (parent) {
      if (current.byKey.has(parent)) {
        activeKey.value = parent;
        return;
      }
      parent = previous?.byKey.get(parent)?.parent;
    }
    activeKey.value =
      (
        current.items.find((row) => row.node.file?.path === props.selectedPath) ??
        current.items[Math.min(old?.index ?? 0, current.items.length - 1)]
      )?.key ?? null;
  },
  { immediate: true, flush: "sync" },
);

function focusNode(node: PathTreeNode<T>) {
  const row = model.value.byKey.get(nodeKey(node));
  if (!row) return;
  activeKey.value = row.key;
  root.value?.focus({ preventScroll: true });
}
function onFocusIn(event: FocusEvent) {
  focused.value = true;
  if (event.target !== root.value) {
    // Context menus can return focus to a logical file row. Transfer it to the
    // stable owner before virtualization recycles that row for another path.
    const target =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-path-tree-key]")
        : null;
    if (target && model.value.byKey.has(target.dataset.pathTreeKey ?? ""))
      activeKey.value = target.dataset.pathTreeKey!;
    root.value?.focus({ preventScroll: true });
  } else if (
    !(event.relatedTarget instanceof Node && root.value?.contains(event.relatedTarget)) &&
    active.value
  ) {
    list.value?.scrollToIndex(active.value.index);
  }
}
function onFocusOut(event: FocusEvent) {
  if (!(event.relatedTarget instanceof Node && root.value?.contains(event.relatedTarget))) {
    focused.value = false;
    typedPrefix = "";
  }
}

function toggleFolder(node: PathTreeNode<T>) {
  const next = new Map(expanded.value);
  next.set(node.id, !(next.get(node.id) ?? true));
  expanded.value = next;
}

function onRowClick(node: PathTreeNode<T>, event: MouseEvent) {
  focusNode(node);
  if (node.kind === "folder" && node.children?.length) {
    if (event.detail < 2) toggleFolder(node);
    return;
  }
  if (node.file) emit("select", node.file);
}

function onRowDblClick(node: PathTreeNode<T>) {
  focusNode(node);
  if (node.file) emit("open", node.file);
}

let typedPrefix = "";
let typedAt = 0;
function onTreeKeydown(event: KeyboardEvent) {
  // The disclosure button already handles Enter/Space through its native click.
  if (
    event.target !== root.value &&
    !(event.target instanceof HTMLElement && event.target.hasAttribute("data-path-tree-key"))
  )
    return;
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  const targetKey =
    event.target instanceof HTMLElement ? event.target.dataset.pathTreeKey : undefined;
  if (targetKey && model.value.byKey.has(targetKey)) activeKey.value = targetKey;
  const row = active.value;
  if (!row) return;
  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    ((event.key === "ContextMenu" && !event.shiftKey) || (event.key === "F10" && event.shiftKey))
  ) {
    if (!row.node.file) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    void openKeyboardMenu();
    return;
  }
  if (event.altKey || (event.shiftKey && (event.key.length !== 1 || event.key === " "))) return;
  if ((event.ctrlKey || event.metaKey) && event.key !== "Home" && event.key !== "End") return;
  let index = row.index;
  switch (event.key) {
    case "ArrowDown":
      index++;
      break;
    case "ArrowUp":
      index--;
      break;
    case "Home":
      index = 0;
      break;
    case "End":
      index = model.value.items.length - 1;
      break;
    case "PageDown":
      index += Math.max(1, Math.floor((list.value?.el?.clientHeight ?? ROW_H) / ROW_H));
      break;
    case "PageUp":
      index -= Math.max(1, Math.floor((list.value?.el?.clientHeight ?? ROW_H) / ROW_H));
      break;
    case "ArrowRight":
      if (row.node.children?.length) {
        if (!row.expanded) toggleFolder(row.node);
        else index++;
      }
      break;
    case "ArrowLeft":
      if (row.expanded) toggleFolder(row.node);
      else if (row.parent) index = model.value.byKey.get(row.parent)!.index;
      break;
    case "Enter":
    case " ":
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (row.node.children?.length) toggleFolder(row.node);
      else if (row.node.file) {
        if (event.key === "Enter") emit("open", row.node.file);
        else emit("select", row.node.file);
      }
      return;
    default: {
      if (event.key.length !== 1 || event.ctrlKey || event.metaKey) return;
      const now = performance.now();
      typedPrefix =
        now - typedAt < 700
          ? typedPrefix + event.key.toLocaleLowerCase()
          : event.key.toLocaleLowerCase();
      typedAt = now;
      const repeated = [...typedPrefix].every((letter) => letter === typedPrefix[0]);
      if (repeated) typedPrefix = typedPrefix[0]!;
      const prefix = repeated ? typedPrefix[0]! : typedPrefix;
      const start = row.index + (repeated || prefix.length === 1 ? 1 : 0);
      for (let offset = 0; offset < model.value.items.length; offset++) {
        const candidate = (start + offset) % model.value.items.length;
        if (model.value.items[candidate]!.node.name.toLocaleLowerCase().startsWith(prefix)) {
          index = candidate;
          break;
        }
      }
    }
  }
  event.preventDefault();
  event.stopPropagation();
  if (event.key.length !== 1) typedPrefix = "";
  const next = model.value.items[Math.max(0, Math.min(model.value.items.length - 1, index))];
  if (next) {
    activeKey.value = next.key;
    list.value?.scrollToIndex(next.index);
  }
}

async function openKeyboardMenu() {
  const row = active.value;
  if (!row?.node.file) return;
  const current = model.value;
  const owner = root.value;
  if (!owner) return;
  list.value?.scrollToIndex(row.index);
  await nextTick();
  // Navigation, refreshed results and focus changes must not revive a queued menu.
  if (
    model.value !== current ||
    active.value !== row ||
    root.value !== owner ||
    owner?.ownerDocument.activeElement !== owner
  )
    return;
  const element = owner.querySelector<HTMLElement>(`[data-path-tree-index="${row.index}"]`);
  if (!element) return;
  const rect = element.getBoundingClientRect();
  emit("context", { file: row.node.file, x: rect.left + Math.min(24, rect.width), y: rect.bottom });
}

function onContext(node: PathTreeNode<T>, e: MouseEvent) {
  if (!node.file) return;
  focusNode(node);
  markContextHandled(e);
  // Context selection belongs to the consumer. Its ordinary select handler
  // may immediately open a diff and unmount the menu's source view.
  emit("context", { file: node.file, x: e.clientX, y: e.clientY });
}

function labelFor(node: PathTreeNode<T>, fullPaths = false) {
  const file = node.file;
  if (!file?.origPath) return fullPaths ? (file?.path ?? node.id).replace(/\\/g, "/") : node.name;
  const from = file.origPath.replace(/\\/g, "/");
  const to = file.path.replace(/\\/g, "/");
  const fromBase = from.lastIndexOf("/") + 1;
  const toBase = to.lastIndexOf("/") + 1;
  if (fullPaths || props.mode === "flat" || from.slice(0, fromBase) !== to.slice(0, toBase)) {
    return `${from} → ${to}`;
  }
  return `${from.slice(fromBase)} → ${node.name}`;
}
</script>

<template>
  <div
    ref="root"
    role="tree"
    tabindex="0"
    :aria-label="t('log.changedFiles')"
    :aria-activedescendant="activeDescendant"
    :aria-describedby="!files.length ? `${treeId}-empty` : undefined"
    class="flex min-h-0 flex-1 flex-col"
    :class="
      activeDescendant
        ? 'focus-visible:outline-none'
        : 'focus-visible:outline focus-visible:outline-ring focus-visible:-outline-offset-1'
    "
    @keydown="onTreeKeydown"
    @focusin="onFocusIn"
    @focusout="onFocusOut"
  >
    <div
      v-if="!files.length"
      :id="`${treeId}-empty`"
      class="min-h-0 flex-1 px-3 py-4 text-xs text-muted-foreground"
    >
      {{ resolvedEmpty }}
    </div>
    <VirtualList
      v-else
      ref="list"
      class="text-[12.5px]"
      :items="model.items"
      :item-height="ROW_H"
      :overscan="16"
      :get-key="(row) => row.key"
      recycle-keys
    >
      <template #default="{ item: row }">
        <div
          :id="rowId(row.index)"
          role="treeitem"
          :aria-level="row.node.depth + 1"
          :aria-posinset="row.position"
          :aria-setsize="row.size"
          :aria-expanded="row.node.children?.length ? row.expanded : undefined"
          :aria-selected="row.node.file ? row.node.file.path === selectedPath : undefined"
          :aria-label="labelFor(row.node)"
          class="flex h-[22px] cursor-pointer select-none items-center pr-2 focus-visible:outline focus-visible:outline-ring"
          :class="[
            vcsStyle ? 'mx-1 gap-1 rounded-md' : 'gap-0.5',
            selectedPath && row.node.file?.path === selectedPath
              ? (vcsStyle ? 'bg-selection text-selection-foreground' : 'bg-accent')
              : (vcsStyle ? 'hover:bg-hover-surface' : 'hover:bg-accent/50'),
            focused && row.key === activeKey
              ? 'outline outline-1 -outline-offset-1 outline-ring'
              : '',
          ]"
          :style="{ paddingLeft: `${(vcsStyle ? 6 : 8) + row.node.depth * (vcsStyle ? 14 : 12)}px` }"
          tabindex="-1"
          :data-path-tree-key="row.key"
          :data-path-tree-index="row.index"
          :data-path-tree-file="row.node.file?.path"
          @click="onRowClick(row.node, $event)"
          @dblclick="onRowDblClick(row.node)"
          @contextmenu="onContext(row.node, $event)"
        >
          <button
            v-if="row.node.kind === 'folder' && row.node.children?.length"
            type="button"
            tabindex="-1"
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
          <FileTypeIcon :name="row.node.name" :kind="row.node.kind" :expanded="row.expanded" :class="vcsStyle ? '!size-4' : undefined" />
          <span
            class="min-w-0 truncate"
            :title="labelFor(row.node, true)"
            :class="row.node.file ? statusClass(row.node.file) : 'text-foreground'"
          >
            {{ vcsStyle ? row.node.name : labelFor(row.node) }}
          </span>
          <span
            v-if="vcsStyle && mode === 'flat' && row.node.file && splitDisplayPath(row.node.file.path).parent"
            class="min-w-0 truncate text-muted-foreground"
          >{{ splitDisplayPath(row.node.file.path).parent }}</span>
          <span v-if="vcsStyle && row.node.file?.origPath" class="min-w-0 truncate text-muted-foreground">
            {{ t('pathTree.renameFrom', { path: renameOrigin(row.node.file.path, row.node.file.origPath) }) }}
          </span>
          <span v-if="fileCounts.has(row.key)" class="shrink-0 text-muted-foreground">
            {{ t('commitTw.pathCount', fileCounts.get(row.key)!) }}
          </span>
        </div>
      </template>
    </VirtualList>
  </div>
</template>
