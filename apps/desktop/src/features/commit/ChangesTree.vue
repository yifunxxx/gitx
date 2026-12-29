<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from "vue";
import { ChevronDown, ChevronRight } from "@lucide/vue";
import type { ChangesListMode, FileChange } from "@/lib/backend";
import { useChangesStore, type ChangesSection } from "@/stores/changesStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  buildPathTree,
  type PathTreeFileMeta,
  type PathTreeNode,
} from "@/lib/path-tree/buildPathTree";
import { renameOrigin } from "@/lib/path-tree/buildPathTree";
import FileTypeIcon from "@/components/files/FileTypeIcon.vue";
import VirtualList from "@/components/common/VirtualList.vue";
import IndeterminateCheckbox from "@/components/common/IndeterminateCheckbox.vue";
import { markContextHandled } from "@/lib/contextMenu";
import { useI18n } from "vue-i18n";
import { statusClass } from "./statusColor";
import {
  activeFileDrag,
  currentFileDrag,
  endFileDrag,
  matchesFileDrag,
  staysInDropTarget,
} from "@/features/file-tree/fileDrag";
import { relativeToRoot } from "@/lib/projectFilePath";
import { toast } from "@/composables/useToast";

import type { AmendTree } from "./useAmendTree";

const props = defineProps<{ previewDiff?: boolean; amendTree?: AmendTree | null }>();
const { t } = useI18n();
const changes = useChangesStore();
const workspace = useWorkspaceStore();
const settings = useSettingsStore();
const dropSection = ref<string | null>(null);
// The status snapshot and the active drag are replaced as a whole. Keep only
// this gesture's match, including a negative result, and release it on change.
let matchedPaths: string[] | undefined;
watch(
  [activeFileDrag, () => changes.snapshot, () => workspace.repoId, () => workspace.repoPath],
  () => {
    matchedPaths = undefined;
    dropSection.value = null;
  },
  { flush: "sync" },
);
function matchesPath(path: string, selected: ReadonlySet<string>) {
  if (selected.has(path)) return true;
  for (let end = path.indexOf("/"); end >= 0; end = path.indexOf("/", end + 1)) {
    if (selected.has(path.slice(0, end))) return true;
  }
  return false;
}
function draggedChanges(row: Row): string[] {
  if (row.kind !== "header" || !row.section.startsWith("changelist:")) return [];
  const source = currentFileDrag(
    workspace.folderPath,
    workspace.navigationToken(),
    workspace.appliedOpenToken(),
  );
  const snapshot = changes.snapshot;
  const root = workspace.repoPath;
  if (!source || !root || !snapshot || snapshot.repoId !== workspace.repoId) return [];
  if (matchedPaths) return matchedPaths;

  const selected = new Set<string>();
  for (const path of source.paths) {
    const relative = relativeToRoot(source.folder, path, root);
    if (relative !== null) selected.add(relative);
  }
  const paths: string[] = [];
  if (selected.size) {
    for (const { kind, path } of snapshot.files) {
      if (kind !== "ignored" && kind !== "unmerged" && matchesPath(path, selected)) paths.push(path);
    }
  }
  matchedPaths = paths;
  return paths;
}
function dragOverList(event: DragEvent, row: Row) {
  const accepted = matchesFileDrag(event) && draggedChanges(row).length > 0;
  dropSection.value = accepted ? row.section : null;
  if (!accepted) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
}
function leaveList(event: DragEvent, row: Row) {
  // The next target can receive dragenter before the previous one gets leave.
  if (row.kind === "header" && dropSection.value === row.section && !staysInDropTarget(event))
    dropSection.value = null;
}
async function dropOnList(event: DragEvent, row: Row) {
  dropSection.value = null;
  if (!matchesFileDrag(event)) return;
  const paths = draggedChanges(row);
  endFileDrag();
  if (paths.length)
    await changes.moveToChangelist(paths, row.section.slice("changelist:".length));
  else toast({ title: t("fileOps.noChangesToMove") });
}
const emit = defineEmits<{
  openAmendDiff: [path: string];
  openDiff: [path: string, section: ChangesSection];
  followPreview: [path: string, section: ChangesSection];
  openFile: [path: string, section: ChangesSection];
  context: [
    payload: {
      path: string | null;
      section: ChangesSection;
      x: number;
      y: number;
      header: boolean;
      directory?: boolean;
    },
  ];
}>();
type FileMeta = PathTreeFileMeta & { change: FileChange };
type TreeSection = ChangesSection | "amend";
type Section = { section: TreeSection; label: string; files: FileChange[]; active?: boolean; detail?: string };
type SectionModel = {
  readonly metas: FileMeta[];
  readonly nodes: PathTreeNode<FileMeta>[];
  readonly counts: Map<PathTreeNode<FileMeta>, number>;
};
type ModeledSection = Section & { model: SectionModel };
type Position = {
  key: string;
  section: TreeSection;
  parent: string | null;
  level: number;
  position: number;
  siblings: number;
  expanded: boolean;
};
type HeaderRow = Position & { kind: "header"; label: string; count: number; active?: boolean; detail?: string };
type FileRow = Position & {
  kind: "file";
  node: PathTreeNode<FileMeta>;
  compactLabel?: string;
  count?: number;
};
type Row = HeaderRow | FileRow;

const ROW_H = 22;
const tree = ref<HTMLElement | null>(null);
const list = ref<{
  el: HTMLElement | null;
  scrollToIndex: (index: number) => void;
  isIndexVisible: (index: number) => boolean;
} | null>(null);
const idPrefix = `changes-${useId()}`;
const rowId = (row: Row) => `${idPrefix}-${encodeURIComponent(row.key)}`;
const collapsed = ref(new Set<string>());
const currentKey = ref<string | null>(null);
const anchorKey = ref<string | null>(null);

const listMode = computed<ChangesListMode>(() => settings.settings?.git?.changesListMode ?? "tree");

// Building/sorting the path trees depends only on repository data, never on
// scrolling, selection or expanding a folder.
function sectionModel(files: FileChange[]): SectionModel {
  // Keep the model independent of the header. Renames can reuse it without
  // retaining a chain of previous sections or making collapsed sections eager.
  let metas: FileMeta[] | undefined;
  let nodes: PathTreeNode<FileMeta>[] | undefined;
  let counts: Map<PathTreeNode<FileMeta>, number> | undefined;
  const getMetas = () =>
    (metas ??= files.map((file) => ({
      path: file.path,
      origPath: file.origPath,
      change: file,
      directoryLeaf: file.path.endsWith("/") || file.path.endsWith("\\"),
    })));
  return {
    get metas() {
      return getMetas();
    },
    get nodes() {
      return (nodes ??= buildPathTree(getMetas()));
    },
    get counts() {
      if (counts) return counts;
      counts = new Map();
      const pending = [...this.nodes];
      for (let i = 0; i < pending.length; i++) {
        for (const child of pending[i]!.children ?? []) pending.push(child);
      }
      for (let i = pending.length - 1; i >= 0; i--) {
        const node = pending[i]!;
        if (!node.children?.length) continue;
        let count = node.file ? 1 : 0;
        for (const child of node.children) count += counts.get(child) ?? 1;
        counts.set(node, count);
      }
      return counts;
    },
  };
}
const sections = computed<ModeledSection[]>((previous) => {
  const groups: Section[] = changes.showStagingGroups
    ? [
        { section: "staged", label: changes.stagingMode ? "Staged" : t("commitTw.stagedChanges"), files: changes.staged },
        { section: "unstaged", label: changes.stagingMode ? "Unstaged" : t("commitTw.unstagedChanges"), files: changes.visibleUnstaged },
      ]
    : (changes.changelists?.lists ?? [{ id: "default", name: "Changes", active: true }]).map(
        (item) => ({
          section: `changelist:${item.id}` as ChangesSection,
          label: item.name,
          files: changes.filesForChangelist(item.id),
          active: item.active,
        }),
      );
  if (!changes.showStagingGroups) {
    groups.sort((a, b) => Number(!!b.active) - Number(!!a.active) ||
      a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" }));
  }
  const keepEmptyLists = !changes.showStagingGroups && groups.length > 1;
  if (changes.showUnversionedSeparately && changes.unversioned.length)
    groups.push({ section: "unversioned", label: t("changelist.unversioned"), files: changes.unversioned });
  if (changes.showIgnoredFiles && changes.ignored.length)
    groups.push({ section: "ignored", label: t("changelist.ignored"), files: changes.ignored });
  if (changes.conflicted.length)
    groups.unshift({ section: "conflicts", label: t("changelist.conflicts"), files: changes.conflicted });
  const amend = props.amendTree;
  if (amend) groups.unshift(amend.state === "ready"
    ? { section: "amend", label: amend.subject || amend.sha.slice(0, 8), files: amend.files, detail: amend.sha.slice(0, 8) }
    : { section: "amend", label: t(amend.state === "loading" ? "commit.amendFilesLoading" : "commit.amendFilesFailed"), files: [] });
  const before = new Map(previous?.map((group) => [group.section, group]));
  const next = groups.filter((group) => group.section === "amend" || group.files.length || (keepEmptyLists && group.section.startsWith("changelist:"))).map((group) => {
    const old = before.get(group.section);
    const sameFiles = old?.files === group.files;
    if (sameFiles && old.label === group.label && old.active === group.active && old.detail === group.detail) return old;
    return { ...group, model: sameFiles ? old.model : sectionModel(group.files) };
  });
  return previous?.length === next.length && next.every((group, index) => group === previous[index])
    ? previous
    : next;
});
const isEmpty = computed(() => !sections.value.length);
const rows = computed<Row[]>(() => {
  const out: Row[] = [];
  const flat = listMode.value === "flat";
  for (const [index, group] of sections.value.entries()) {
    const key = JSON.stringify([group.section]);
    const header: HeaderRow = {
      kind: "header",
      key,
      section: group.section,
      label: group.label,
      count: group.files.length,
      active: group.active,
      detail: group.detail,
      expanded: !collapsed.value.has(key),
      parent: null,
      level: 1,
      position: index + 1,
      siblings: sections.value.length,
    };
    out.push(header);
    if (!header.expanded) continue;

    if (flat) {
      const files = [...group.model.metas].sort((a, b) => a.path.localeCompare(b.path));
      files.forEach((meta, position) => {
        const name = meta.path.replace(/\\/g, "/");
        out.push({
          kind: "file",
          key: JSON.stringify([group.section, meta.directoryLeaf ? "folder" : "file", meta.path]),
          section: group.section,
          node: {
            id: meta.path,
            name,
            kind: meta.directoryLeaf ? "folder" : "file",
            depth: 0,
            file: meta,
          },
          expanded: false,
          parent: key,
          level: 2,
          position: position + 1,
          siblings: files.length,
        });
      });
      continue;
    }

    // Iterative DFS — preserve parent keys for ArrowLeft / collapse ancestry.
    const stack: { nodes: PathTreeNode<FileMeta>[]; parent: string; index: number; level: number }[] = [
      { nodes: group.model.nodes, parent: key, index: 0, level: 2 },
    ];
    while (stack.length) {
      const frame = stack[stack.length - 1]!;
      if (frame.index >= frame.nodes.length) {
        stack.pop();
        continue;
      }
      let node = frame.nodes[frame.index]!;
      let compactLabel: string | undefined;
      // Keep actual path identity and never swallow a selectable directory entry.
      while (!node.file && node.children?.length === 1) {
        const child = node.children[0]!;
        if (child.kind !== "folder" || child.file) break;
        compactLabel = `${compactLabel ?? node.name}/${child.name}`;
        node = child;
      }
      const position = frame.index + 1;
      frame.index += 1;
      const rowKey = JSON.stringify([group.section, node.kind, node.id]);
      const isFolder = !!node.children?.length;
      const expanded = isFolder && !collapsed.value.has(rowKey);
      out.push({
        kind: "file",
        key: rowKey,
        section: group.section,
        node,
        compactLabel,
        count: isFolder ? group.model.counts.get(node) : undefined,
        expanded,
        parent: frame.parent,
        level: frame.level,
        position,
        siblings: frame.nodes.length,
      });
      if (expanded) {
        stack.push({ nodes: node.children!, parent: rowKey, index: 0, level: frame.level + 1 });
      }
    }
  }
  return out;
});
const indices = computed(() => new Map(rows.value.map((row, index) => [row.key, index])));
const currentIndex = computed(() => indices.value.get(currentKey.value ?? "") ?? 0);
const current = computed(() => rows.value[currentIndex.value]);
const activeDescendant = computed(() =>
  current.value && (list.value?.isIndexVisible(currentIndex.value) ?? currentIndex.value === 0)
    ? rowId(current.value)
    : undefined,
);
const selected = computed(() => new Set(changes.selectedPaths));
const checked = computed(() => new Set(changes.checkedPaths));
const folderChecks = computed(() => {
  const states = new Map<PathTreeNode<FileMeta>, boolean | "mixed">();
  if (changes.stagingMode || listMode.value !== "tree" || !checked.value.size) return states;
  for (const group of sections.value) {
    // Keep hidden sections lazy. Summarize an expanded section once when its
    // data or checks change, never by scanning descendants during row rendering.
    const section = group.section;
    if (section === "amend" || section === "ignored" || collapsed.value.has(JSON.stringify([group.section])))
      continue;
    const stack = group.model.nodes.map((node) => ({ node, visited: false }));
    while (stack.length) {
      const { node, visited } = stack.pop()!;
      if (node.children?.length && !visited) {
        stack.push({ node, visited: true });
        for (const child of node.children) stack.push({ node: child, visited: false });
        continue;
      }
      let any = false;
      let all = true;
      if (node.file) {
        any = changes.isChecked(node.file.change.path, section);
        all = any;
      }
      for (const child of node.children ?? []) {
        const state = states.get(child) ?? false;
        any ||= state !== false;
        all &&= state === true;
      }
      states.set(node, all ? true : any ? "mixed" : false);
    }
  }
  return states;
});

watch(
  [() => workspace.repoPath, () => changes.stagingMode],
  () => {
    collapsed.value = new Set();
    currentKey.value = anchorKey.value = null;
  },
  { flush: "sync" },
);
watch(
  rows,
  (next, previous = []) => {
    if (anchorKey.value && !indices.value.has(anchorKey.value)) anchorKey.value = null;
    if (currentKey.value && indices.value.has(currentKey.value)) return;
    const oldIndex = previous.findIndex((row) => row.key === currentKey.value);
    let parent: string | null = previous[oldIndex]?.parent ?? null;
    // Collapsing an ancestor moves the active descendant back to that ancestor.
    while (parent && (!indices.value.has(parent) || !collapsed.value.has(parent)))
      parent = previous.find((row) => row.key === parent)?.parent ?? null;
    currentKey.value =
      parent ?? next[Math.max(0, Math.min(oldIndex, next.length - 1))]?.key ?? null;
  },
  { immediate: true },
);

function focusRow(row: Row) {
  currentKey.value = row.key;
  tree.value?.focus({ preventScroll: true });
  list.value?.scrollToIndex(indices.value.get(row.key) ?? 0);
}
function expandable(row: Row) {
  return row.kind === "header" ? row.count > 0 : !!row.node.children?.length;
}
function toggle(row: Row) {
  if (!expandable(row)) return;
  focusRow(row);
  const next = new Set(collapsed.value);
  if (row.expanded) next.add(row.key);
  else next.delete(row.key);
  collapsed.value = next;
}
function expandAll() {
  collapsed.value = new Set();
}
function collapseAll() {
  collapsed.value = new Set(sections.value.filter((section) => section.files.length)
    .map((section) => JSON.stringify([section.section])));
}
async function locateFile(path: string) {
  const candidates = sections.value.filter((group) => group.section !== "amend" && group.files.some((file) => file.path === path));
  const group = candidates.find((group) => group.section === changes.selectedSection) ?? candidates[0];
  if (!group || group.section === "amend") return;
  // Unfold only the ancestors of the requested path, not unrelated branches.
  collapsed.value = new Set([...collapsed.value].filter((key) => {
    const [section, , directory] = JSON.parse(key) as [string, string?, string?];
    return section !== group.section || (directory && !path.startsWith(`${directory}/`));
  }));
  changes.select(path, group.section);
  await nextTick();
  const row = rows.value.find((item) => item.section === group.section && filePath(item) === path);
  if (row) focusRow(row);
}
defineExpose({ expandAll, collapseAll, locateFile });

function filePath(row: Row) {
  return row.kind === "file" && !row.node.children?.length ? row.node.file?.change.path : undefined;
}
function directoryPath(row: Row) {
  return row.kind === "file" && row.node.kind === "folder" ? row.node.id : undefined;
}
function selectRow(
  row: Row,
  event: Pick<MouseEvent, "shiftKey" | "ctrlKey" | "metaKey">,
  focusOnly = false,
) {
  focusRow(row);
  const path = filePath(row);
  if (!path || focusOnly || row.section === "amend") return;
  const multi = event.ctrlKey || event.metaKey;
  const anchor = anchorKey.value ? rows.value[indices.value.get(anchorKey.value) ?? -1] : undefined;
  if (event.shiftKey && anchor?.section === row.section && filePath(anchor)) {
    const from = indices.value.get(anchor.key)!;
    const to = indices.value.get(row.key)!;
    const paths = rows.value
      .slice(Math.min(from, to), Math.max(from, to) + 1)
      .filter((item) => item.section === row.section)
      .map(filePath)
      .filter((path): path is string => !!path);
    changes.selectedPaths =
      multi && changes.selectedSection === row.section
        ? [...new Set([...changes.selectedPaths, ...paths])]
        : paths;
    changes.selectedSection = row.section;
  } else {
    changes.select(path, row.section, multi && !event.shiftKey);
    anchorKey.value = row.key;
  }
  if (!props.previewDiff && !multi && !event.shiftKey) emit("followPreview", path, row.section);
}
function onClick(row: Row, event: MouseEvent) {
  // Selection, preview and expansion belong to the first press. The second
  // press only completes a potential double-click on the same virtual row.
  if (event.altKey || event.detail > 1) return;
  if (expandable(row)) toggle(row);
  else selectRow(row, event);
}
function onDblClick(row: Row, event: MouseEvent) {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const path = filePath(row);
  if (!path) return;
  if (row.section === "amend") emit("openAmendDiff", path);
  else emit("openDiff", path, row.section);
}
function showCheckbox(row: Row) {
  return (
    !changes.stagingMode &&
    row.section !== "amend" && row.section !== "ignored" && row.section !== "conflicts" &&
    (row.kind === "header" ? row.count > 0 : !!row.node.file || !!row.node.children?.length)
  );
}
function checkState(row: Row): boolean | "mixed" | undefined {
  if (row.section === "amend" || !showCheckbox(row)) return undefined;
  if (row.kind === "file")
    return row.node.children?.length
      ? (folderChecks.value.get(row.node) ?? false)
      : changes.isChecked(filePath(row)!, row.section);
  const state = changes.checkStateForSection(row.section);
  return state === "partial" ? "mixed" : state === "all";
}
function toggleCheck(row: Row) {
  focusRow(row);
  if (row.section === "amend" || !showCheckbox(row)) return;
  if (row.kind === "header") changes.toggleCheckSection(row.section);
  else if (row.node.children?.length) {
    const remove = checkState(row) === true;
    const paths: string[] = [];
    const stack = [row.node];
    while (stack.length) {
      const node = stack.pop()!;
      if (node.file) {
        paths.push(node.file.change.path);
      }
      for (const child of node.children ?? []) stack.push(child);
    }
    changes.setCheckedInSection(paths, row.section, !remove);
  } else changes.toggleChecked(filePath(row)!, row.section);
}
function isSelected(row: Row) {
  const path = filePath(row);
  if (row.section === "amend") return !!path && row.key === currentKey.value;
  return !!path && changes.selectedSection === row.section && selected.value.has(path);
}
function openContext(row: Row, x: number, y: number) {
  if (row.section === "amend") return;
  focusRow(row);
  if (row.kind === "header") {
    // Changelist headers (including empty custom lists) need a menu for Delete / Move.
    if (!row.section.startsWith("changelist:")) return;
    if (changes.selectedSection !== row.section) {
      changes.selectedSection = row.section;
      changes.selectedPaths = [];
    }
    emit("context", {
      path: null,
      section: row.section,
      x,
      y,
      header: true,
    });
    return;
  }
  const directory = directoryPath(row);
  if (directory) {
    emit("context", {
      path: directory,
      section: row.section,
      x,
      y,
      header: false,
      directory: true,
    });
    return;
  }
  const path = filePath(row);
  if (!path) return;
  if (!isSelected(row)) {
    changes.select(path, row.section);
    anchorKey.value = row.key;
  }
  emit("context", { path, section: row.section, x, y, header: false });
}
function onContext(row: Row, event: MouseEvent) {
  if (row.section === "amend") return;
  if (row.kind === "header") {
    if (!row.section.startsWith("changelist:")) return;
  } else if (!directoryPath(row) && !filePath(row)) {
    return;
  }
  markContextHandled(event);
  openContext(row, event.clientX, event.clientY);
}
function onKeydown(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    (event.target as HTMLElement).closest("input,button,textarea,select,[contenteditable=true]")
  )
    return;
  const row = current.value;
  if (!row) return;
  const multi = event.ctrlKey || event.metaKey;
  const index = currentIndex.value;
  const page = Math.max(1, Math.floor((list.value?.el?.clientHeight || 400) / ROW_H));
  const target =
    event.key === "ArrowDown"
      ? index + 1
      : event.key === "ArrowUp"
        ? index - 1
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? rows.value.length - 1
            : event.key === "PageDown"
              ? index + page
              : event.key === "PageUp"
                ? index - page
                : null;
  if (target !== null) {
    event.preventDefault();
    event.stopPropagation();
    selectRow(
      rows.value[Math.max(0, Math.min(rows.value.length - 1, target))]!,
      event,
      multi && !event.shiftKey,
    );
    return;
  }
  if (event.repeat) return;
  const contextKey =
    !multi &&
    ((event.key === "F10" && event.shiftKey) || (event.key === "ContextMenu" && !event.shiftKey));
  if (
    contextKey && row.section !== "amend" &&
    (directoryPath(row) ||
      filePath(row) ||
      (row.kind === "header" && row.section.startsWith("changelist:")))
  ) {
    event.preventDefault();
    event.stopPropagation();
    const bounds =
      document.getElementById(rowId(row))?.getBoundingClientRect() ??
      tree.value!.getBoundingClientRect();
    openContext(row, bounds.left + 20, bounds.bottom);
    return;
  }
  if (event.shiftKey || (multi && event.key !== " ")) return;
  if (!["ArrowLeft", "ArrowRight", "Enter", "F4", " "].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.key === "ArrowLeft") {
    if (expandable(row) && row.expanded) toggle(row);
    else if (row.parent) focusRow(rows.value[indices.value.get(row.parent)!]!);
  } else if (event.key === "ArrowRight") {
    if (expandable(row)) {
      if (!row.expanded) toggle(row);
      else selectRow(rows.value[index + 1]!, event);
    }
  } else if (event.key === "Enter") {
    if (expandable(row)) toggle(row);
    else if (filePath(row)) {
      if (row.section === "amend") { emit("openAmendDiff", filePath(row)!); return; }
      if (!isSelected(row)) {
        changes.select(filePath(row)!, row.section);
        anchorKey.value = row.key;
      }
      emit("openDiff", filePath(row)!, row.section);
    }
  } else if (event.key === "F4") {
    const path = filePath(row);
    if (path && row.section === "amend") emit("openAmendDiff", path);
    else if (path && row.section !== "amend") emit("openFile", path, row.section);
  } else if (row.section === "amend") return;
  else if (multi || changes.stagingMode) {
    if (filePath(row)) {
      changes.select(filePath(row)!, row.section, true);
      anchorKey.value = row.key;
    }
  } else toggleCheck(row);
}
function recreated(row: FileRow) {
  return row.section !== "amend" && row.node.file && changes.recreatedPaths?.has(row.node.file.change.path);
}
function labelFor(row: FileRow) {
  if (recreated(row)) return `${row.node.name} · ${t("commitTw.recreated")}`;
  if (row.compactLabel) return row.compactLabel;
  const { node } = row;
  const file = node.file?.change;
  if (file?.origPath) {
    const from = renameOrigin(file.path, file.origPath);
    return `${from} → ${node.name}`;
  }
  return node.name;
}
</script>

<template>
  <div v-if="isEmpty" class="min-h-0 flex-1 px-3 py-6 text-xs text-muted-foreground">
    {{ t("empty.noChanges") }}
  </div>
  <div
    v-else
    ref="tree"
    role="tree"
    tabindex="0"
    aria-multiselectable="true"
    :aria-label="t('commitTw.changesTree')"
    :aria-activedescendant="activeDescendant"
    class="changes-tree flex min-h-0 flex-1 flex-col text-[12.5px] outline-none"
    @keydown="onKeydown"
    @focus.self="list?.scrollToIndex(currentIndex)"
  >
    <VirtualList
      ref="list"
      :items="rows"
      :item-height="ROW_H"
      :overscan="16"
      :get-key="(row) => row.key"
      :scroll-tabindex="-1"
      recycle-keys
      preserve-scroll-anchor
    >
      <template #default="{ item: row }">
        <div
          :id="rowId(row)"
          role="treeitem"
          :aria-label="row.kind === 'header' ? `${row.label} (${row.count})` : labelFor(row)"
          :aria-level="row.level"
          :aria-posinset="row.position"
          :aria-setsize="row.siblings"
          :aria-expanded="expandable(row) ? row.expanded : undefined"
          :aria-selected="filePath(row) ? isSelected(row) : undefined"
          :aria-checked="checkState(row)"
          :data-current="row.key === current?.key"
          :data-path="filePath(row)"
          :data-section="row.section"
          class="mx-1 flex h-[22px] min-w-0 cursor-pointer items-center gap-1 rounded-md pr-2"
          :class="
            isSelected(row)
              ? 'bg-selection text-selection-foreground'
              : 'text-foreground hover:bg-hover-surface'
          "
          :style="{
            paddingLeft: `${
              6 + (row.level - 1) * 14
            }px`,
          }"
          @click="onClick(row, $event)"
          @dblclick="onDblClick(row, $event)"
          @contextmenu="onContext(row, $event)"
          @dragenter="dragOverList($event, row)"
          @dragover="dragOverList($event, row)"
          @dragleave="leaveList($event, row)"
          @drop.prevent="dropOnList($event, row)"
          :data-drop-target="dropSection === row.section && row.kind === 'header'"
        >
          <button
            v-if="expandable(row)"
            type="button"
            tabindex="-1"
            :aria-label="row.kind === 'header' ? row.label : labelFor(row)"
            :aria-expanded="row.expanded"
            class="flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground"
            @mousedown.prevent
            @click.stop="$event.detail < 2 && toggle(row)"
            @dblclick.stop
          >
            <ChevronDown v-if="row.expanded" class="h-3 w-3" />
            <ChevronRight v-else class="h-3 w-3" />
          </button>
          <span v-else class="inline-block h-4 w-4 shrink-0" />
          <template v-if="row.kind === 'header'">
            <IndeterminateCheckbox
              v-if="showCheckbox(row)"
              tabindex="-1"
              :checked="checkState(row) === true"
              :indeterminate="checkState(row) === 'mixed'"
              :title="t('commitTw.selectAll')"
              @mousedown.prevent
              @change="toggleCheck(row)"
            />
            <span class="truncate" :class="row.active ? 'font-semibold' : 'font-medium'">{{ row.label }}</span>
            <span v-if="row.detail" class="shrink-0 font-mono text-muted-foreground">{{ row.detail }}</span>
            <span v-if="row.section !== 'amend' || row.detail" aria-hidden="true" class="shrink-0 text-muted-foreground">{{ t('commitTw.pathCount', row.count) }}</span>
          </template>
          <template v-else>
            <IndeterminateCheckbox
              v-if="showCheckbox(row)"
              tabindex="-1"
              class="mr-0.5"
              :checked="checkState(row) === true"
              :indeterminate="checkState(row) === 'mixed'"
              :aria-label="labelFor(row)"
              @mousedown.prevent
              @change="toggleCheck(row)"
            />
            <FileTypeIcon :name="row.node.name" :kind="row.node.kind" :expanded="row.expanded" class="!size-4" />
            <span
              class="min-w-0 truncate"
              :title="row.node.id"
              :class="row.node.file ? statusClass(row.node.file.change.kind) : 'text-foreground'"
            >
              {{ row.compactLabel ?? row.node.name }}
            </span>
            <span
              v-if="recreated(row)"
              data-recreated-file
              class="ml-auto max-w-[45%] shrink-0 truncate text-[10px] text-muted-foreground"
              :title="t(changes.stagingMode ? 'commitTw.recreatedStagingHint' : 'commitTw.recreatedHint')"
            >{{ t("commitTw.recreated") }}</span>
            <span v-if="row.node.file?.change.origPath" class="min-w-0 truncate text-muted-foreground">
              {{ t('pathTree.renameFrom', { path: renameOrigin(row.node.file.change.path, row.node.file.change.origPath) }) }}
            </span>
            <span v-if="row.count !== undefined" aria-hidden="true" class="shrink-0 text-muted-foreground">
              {{ t('commitTw.pathCount', row.count) }}
            </span>
            <span
              v-if="row.section !== 'amend' && row.section !== 'conflicts' && filePath(row) && changes.partialForPath(filePath(row)!)"
              class="ml-auto shrink-0 text-[10px] text-muted-foreground"
              :title="t('changelist.partialHint')"
              >{{ t("changelist.partial") }}</span
            >
          </template>
        </div>
      </template>
    </VirtualList>
  </div>
</template>

<style scoped>
.changes-tree:focus-visible [data-current="true"] {
  outline: 1px solid var(--color-ring);
  outline-offset: -1px;
}
.changes-tree [data-drop-target="true"] {
  outline: 1px solid var(--color-ring);
  outline-offset: -1px;
}
</style>
