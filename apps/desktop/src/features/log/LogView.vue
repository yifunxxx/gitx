<script setup lang="ts">
import { formatCommitTime as formatTime } from "@/lib/commitTime";
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Pane, Splitpanes } from "splitpanes";
import { ArrowDownWideNarrow, ArrowUpToLine, CaseSensitive, Check, Cherry, ChevronUp, Database, Eye, LoaderCircle, RefreshCw, Regex, Search, X } from "@lucide/vue";
import { useLogStore } from "@/stores/logStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useSettingsStore } from "@/stores/settingsStore";
import EmptyState from "@/components/common/EmptyState.vue";
import ErrorState from "@/components/common/ErrorState.vue";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import VirtualList from "@/components/common/VirtualList.vue";
import HistoryHeader from "./HistoryHeader.vue";
import LogLoadMore from "./LogLoadMore.vue";
import { Button } from "@/components/ui/button";
import { statusClass } from "@/features/commit/statusColor";
import type { ChangesListMode, FileChangeKind, LogCommit, LogFilters, LogListMode } from "@/lib/backend";
import { toast } from "@/composables/useToast";
import { markContextHandled } from "@/lib/contextMenu";
import { formatErrorMessage } from "@/lib/errors";
import { useRepositoryAction } from "@/composables/useRepositoryAction";
import { ownsWorkspaceInitialReads } from "@/composables/workspaceOpenState";
import { useLogContextMenus, type LogMenuTarget } from "./useLogContextMenus";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import FileListModeButton from "@/components/files/FileListModeButton.vue";
import PathTreeList from "@/components/files/PathTreeList.vue";
import type { ChangedFile } from "@/lib/backend";
import BranchesPane from "@/features/branches/BranchesPane.vue";
import LogToolbarFilters from "./LogToolbarFilters.vue";
import CommitGraphCell from "./CommitGraphCell.vue";
import GraphConnectionsMenu from "./GraphConnectionsMenu.vue";
import { useLogParentLinks } from "./useLogParentLinks";
import { collapseLongGraphEdges, describeGraphJump, type GraphJump, type LongEdgeRow } from "./longGraphEdges";
import {
  layoutCommitGraphIncremental,
  traceParents,
  type GraphLayoutCursor,
  type GraphLayoutResult,
} from "./graphLayout";
import { buildLogTreeRows, logTreeRowKey, type LogTreeRow } from "./buildLogTreeRows";
import { timedSync } from "@/lib/longTaskLog";
import { cancellableWait } from "@/lib/cancellableWait";

import { branchSyncMarkers } from "./branchSyncMarkers";
import { currentBranchCommits } from "./currentBranchCommits";

const props = defineProps<{ standalone?: boolean }>();
const { t } = useI18n();
const log = useLogStore();
const workspace = useWorkspaceStore();
const settings = useSettingsStore();

const {
  ctx,
  fileCtx,
  target,
  fileTarget,
  currentCommitsBySha,
  selectedFile,
  fileList,
  selectFile,
  openContext,
  onFileContext,
  closeCtx,
  closeFileCtx,
  closeMenus,
  canRun,
  runMenu,
  openChangedFile,
  ctxCopy,
  ctxCompareLocal,
  ctxCompareVersions,
  ctxRepoAtRev,
  ctxCombined,
  isOpeningChanges,
  openCommitChanges,
  fileDiff,
  fileHistory,
  ctxCherryPick,
  cherryPickSelection,
  canCherryPick,
  ctxRevert,
  ctxUncommit,
  ctxReword,
  ctxInteractive,
  ctxReset,
  ctxSquash,
  ctxDrop,
  ctxExtract,
} = useLogContextMenus();
const actionWaits = new Set<() => void>();
function cancelActionWaits() {
  for (const cancel of actionWaits) cancel();
  actionWaits.clear();
}
const layoutWaiters = new Set<() => void>();
function finishLayout() {
  for (const resolve of layoutWaiters) resolve();
  layoutWaiters.clear();
}
const captureAction = useRepositoryAction(() => {
  cancelLoadMore();
  cancelActionWaits();
  finishLayout();
});

async function waitForAction<T>(operation: Promise<T>, current: () => boolean) {
  const wait = cancellableWait(operation);
  actionWaits.add(wait.cancel);
  if (!current()) wait.cancel();
  try {
    const result = await wait.result;
    return result.cancelled ? undefined : result.value;
  } finally {
    actionWaits.delete(wait.cancel);
  }
}

const rowHeight = computed(() => props.standalone ? 28 : 22);
const textInput = ref<HTMLInputElement | null>(null);
function filterDraft(applied: () => string, write: (value: string) => void) {
  const draft = ref(applied());
  watch([applied, () => log.filterResetVersion], ([value]) => {
    draft.value = value;
  });
  function apply() {
    // The input displays a list as text. Keep the original Git arguments until edited.
    if (draft.value === applied()) return;
    write(draft.value);
    draft.value = applied();
  }
  return [draft, apply] as const;
}
const [textDraft, applyText] = filterDraft(() => log.filters.text ?? "", log.setTextFilter);
const showCurrentBranch = ref(true);
const showViewOptions = ref(false);
const showInspector = ref(true);
const showAuthor = ref(true);
const showDate = ref(true);
const showHash = ref(false);
const refsOnLeft = ref(true);
function toggleOptions(which: "graph" | "view") {
  closeToolbar();
  if (which === "graph") {
    showViewOptions.value = false;
    log.showGraphOptions = !log.showGraphOptions;
  } else {
    log.showGraphOptions = false;
    showViewOptions.value = !showViewOptions.value;
  }
}
const syncMarkers = computed(() =>
  props.standalone && !log.activeFilterChips.length ? branchSyncMarkers(log.commits, workspace.branch) : null,
);
const currentBranch = computed(() => {
  const revisions = log.filters.revisions;
  const head = workspace.branch;
  const onlyCurrent = revisions?.length === 1 && (revisions[0] === "HEAD" ||
    (!head?.detached && !!head?.head && [head.head, `refs/heads/${head.head}`].includes(revisions[0]!)));
  return showCurrentBranch.value && !onlyCurrent ? currentBranchCommits(log.commits) : new Set<string>();
});
const toolbarFilter = ref<"locate" | null>(null);
const filterPanel = ref<HTMLElement | null>(null);
const filterButton = ref<HTMLElement | null>(null);
function closeToolbar(returnFocus = false) {
  if (!toolbarFilter.value) return;
  toolbarFilter.value = null;
  if (returnFocus) filterButton.value?.focus({ preventScroll: true });
}
async function openToolbar(id: NonNullable<typeof toolbarFilter.value>, event: MouseEvent) {
  if (toolbarFilter.value === id) return closeToolbar(true);
  filterButton.value = event.currentTarget as HTMLElement;
  toolbarFilter.value = id;
  await nextTick();
  filterPanel.value?.querySelector<HTMLInputElement>(`[data-log-field="${id}"] input`)?.focus();
}
function toggleSearchFlag(key: "regex" | "matchCase") {
  log.filters = { ...log.filters, [key]: !log.filters[key] };
  void applySearch();
}
function submitText() {
  const text = textDraft.value.trim();
  if (!log.filters.regex && /^[0-9a-f]{7,64}$/i.test(text)) {
    log.goToInput = text;
    return goToCommit();
  }
  return applySearch();
}
const selectedSet = computed(() => new Set(log.selectedShas));

const { parents: parentLinks, pendingParent } = useLogParentLinks(selectCommit, (sha, ownsFocus) =>
  scrollToCommit(sha, "center", true, ownsFocus),
);

function onParentKeydown(event: KeyboardEvent, run: () => Promise<void>) {
  if (event.defaultPrevented) return;
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  event.stopPropagation();
  if (
    !event.isComposing &&
    event.keyCode !== 229 &&
    !event.repeat &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey
  )
    void run();
}

function revealAnnotation() {
  const target = log.annotationTarget;
  if (!target) return false;
  log.annotationTarget = null;
  log.goToInput = target.sha;
  void goToCommit(false, target.sha);
  return true;
}
watch(() => log.annotationTarget, revealAnnotation, { flush: "post" });
onMounted(() => {
  if (revealAnnotation()) return;
  if (workspace.isRepo && !ownsWorkspaceInitialReads(workspace)) void log.load(true);
});

watch(
  () => workspace.repoPath,
  () => {
    if (workspace.isRepo && !ownsWorkspaceInitialReads(workspace)) void log.load(true);
  },
);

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

const listMode = computed<LogListMode>(() => settings.settings?.git?.logListMode ?? "flat");
const changedFilesListMode = computed<ChangesListMode>(
  () => settings.settings?.git?.logChangedFilesListMode ?? "tree",
);
const graphCursor = shallowRef<GraphLayoutCursor | null>(null);
// Publish text and positional graph rows together. A refresh can prepend or
// reorder commits before the deferred layout runs; mixing generations draws
// the previous commit's connections beside the new commit's message.
function emptyGraphPresentation() {
  return {
    commits: [] as LogCommit[],
    layout: { rows: [], maxLane: 0, colPx: 48 } as GraphLayoutResult,
    collapsed: [] as Array<LongEdgeRow | undefined>,
    optionsKey: "",
  };
}
const graphPresentation = shallowRef(emptyGraphPresentation());
const graphLayout = computed(() => graphPresentation.value.layout);
const graphCommits = computed(() => graphPresentation.value.commits);
const treeRows = shallowRef<LogTreeRow[]>([]);
let treeRaf = 0;
watch(
  () => [workspace.repoPath, workspace.repoId],
  () => {
    graphCursor.value = null;
    graphPresentation.value = emptyGraphPresentation();
    // Tree rows are also a deferred presentation: a new repository must never
    // inherit clickable commits or branch headings from the previous one.
    if (treeRaf) cancelAnimationFrame(treeRaf);
    treeRaf = 0;
    treeRows.value = [];
  },
  { flush: "sync" },
);

function graphOptions() {
  return {
    filtered: !!(
      log.filters.text ||
      log.filters.authors?.length ||
      log.filters.paths?.length ||
      log.filters.since ||
      log.filters.until ||
      log.filters.noMerges ||
      // Ranges and exclusions can remove ancestors just like text/path filters.
      // Plain refs and inclusive ancestor selectors retain incremental lanes.
      log.filters.revisions?.some(
        (revision) =>
          revision.startsWith("^") || revision.includes("..") || /\^(?:!|-\d*)$/.test(revision),
      )
    ),
    firstParent: !!log.filters.firstParent,
  };
}

let graphRaf = 0;
watch(
  () =>
    [
      listMode.value,
      workspace.repoPath,
      workspace.repoId,
      log.commits,
      log.filters.text,
      log.filters.authors,
      log.filters.paths,
      log.filters.since,
      log.filters.until,
      log.filters.noMerges,
      log.filters.firstParent,
      log.filters.revisions,
      log.showLongEdges,
    ] as const,
  () => {
    if (graphRaf) cancelAnimationFrame(graphRaf);
    graphRaf = 0;
    // Tree rows do not display graph lanes. Release the old graph and avoid
    // laying out every hidden edge on refresh; returning to flat schedules
    // the current history before graph cells are shown again.
    if (listMode.value !== "flat") {
      graphCursor.value = null;
      graphPresentation.value = emptyGraphPresentation();
      finishLayout();
      return;
    }
    // Yield past the IPC/Pinia turn so scroll input can be processed first.
    graphRaf = requestAnimationFrame(() => {
      graphRaf = 0;
      const commits = log.commits;
      const { layout: next, cursor } = timedSync(`log.graphLayout n=${commits.length}`, () =>
        layoutCommitGraphIncremental(commits, graphOptions(), graphCursor.value),
      );
      graphCursor.value = cursor;
      graphPresentation.value = {
        commits,
        layout: next,
        collapsed: log.showLongEdges ? [] : collapseLongGraphEdges(next, commits),
        optionsKey: JSON.stringify(log.filters),
      };
      finishLayout();
    });
  },
  { immediate: true },
);

/** Tree rows are rebuilt off the scroll hot path (rAF) so loadMore appends
 * do not synchronously walk the whole history inside the scroll callback. */
watch(
  () =>
    [
      listMode.value,
      log.commits,
      t("log.treeOther"),
      workspace.repoPath,
      workspace.repoId,
    ] as const,
  ([mode, commits, other]) => {
    if (treeRaf) cancelAnimationFrame(treeRaf);
    treeRaf = 0;
    if (mode !== "tree") {
      treeRows.value = [];
      finishLayout();
      return;
    }
    treeRaf = requestAnimationFrame(() => {
      treeRaf = 0;
      treeRows.value = timedSync(`log.treeRows n=${commits.length}`, () =>
        buildLogTreeRows(commits, String(other)),
      );
      finishLayout();
    });
  },
  { immediate: true },
);

// Reuse the rendered order for navigation and ranges. Tree headings occupy
// virtual rows but are not selectable commits.
const commitNavigation = computed(() => {
  const shas: string[] = [];
  const positions = new Map<string, { orderIndex: number; rowIndex: number }>();
  function add(sha: string, rowIndex: number) {
    positions.set(sha, { orderIndex: shas.length, rowIndex });
    shas.push(sha);
  }
  if (listMode.value === "tree") {
    treeRows.value.forEach((row, index) => {
      if (row.kind === "commit") add(row.commit.sha, index);
    });
  } else {
    graphCommits.value.forEach((commit, index) => add(commit.sha, index));
  }
  return { shas, positions };
});

// Bind arrow callbacks and menu items to the published presentation. A delayed
// event from a recycled row must not navigate a newly filtered/replaced graph.
const graphRowJump = computed(() => {
  const presentation = graphPresentation.value;
  const source = captureAction();
  const options = presentation.optionsKey;
  const handlers = new Map<number, (jump: GraphJump) => Promise<void>>();
  return (index: number) => {
    const jumps = presentation.collapsed[index]?.jumps;
    if (!jumps?.length) return;
    const existing = handlers.get(index);
    if (existing) return existing;
    const run = async (jump: GraphJump) => {
      if (
        !source.current() ||
        !jumps.includes(jump) ||
        log.showLongEdges ||
        listMode.value !== "flat" ||
        graphPresentation.value !== presentation ||
        log.commits !== presentation.commits ||
        JSON.stringify(log.filters) !== options ||
        !currentCommitsBySha.value.has(jump.targetSha)
      )
        return;
      const origin = document.activeElement;
      const port = commitListRef.value?.el;
      const menuOpenerSha = origin?.closest('[role="menu"]')
        ? presentation.commits[index]?.sha
        : undefined;
      closeMenus();
      void selectCommit(jump.targetSha);
      await scrollToCommit(
        jump.targetSha,
        "center",
        true,
        () =>
          document.activeElement === origin ||
          document.activeElement === port ||
          (menuOpenerSha !== undefined &&
            document.activeElement instanceof HTMLElement &&
            port?.contains(document.activeElement) === true &&
            document.activeElement.dataset.commitSha === menuOpenerSha),
      );
    };
    handlers.set(index, run);
    return run;
  };
});
const graphMenuActions = computed(() => {
  if (!target.value || log.showLongEdges || listMode.value !== "flat") return [];
  const index = commitNavigation.value.positions.get(target.value.sha)?.rowIndex;
  if (index === undefined) return [];
  const run = graphRowJump.value(index);
  if (!run) return [];
  return [...graphPresentation.value.collapsed[index]!.jumps]
    .sort((a, b) => a.lane - b.lane)
    .map((jump) => ({ jump, run: () => run(jump), ...describeGraphJump(jump, t) }));
});

let loadMoreTimer = 0;
function cancelLoadMore() {
  if (loadMoreTimer) window.clearTimeout(loadMoreTimer);
  loadMoreTimer = 0;
}
// Invalidate synchronously, including A → B → A changes within one Vue tick.
// Do not deeply traverse commits on every update: only their window identity
// matters here. Filters are small and can also change in place.
watch([listMode, () => log.commits], cancelLoadMore, { flush: "sync" });
watch(() => log.filters, cancelLoadMore, { flush: "sync", deep: true });

function nearListBottom(el: HTMLElement) {
  return el.clientHeight > 0 && el.scrollHeight - el.scrollTop - el.clientHeight < 80;
}
/** Trailing debounce: only fetch after scroll settles so loadMore IPC + layout
 * do not collide with an in-flight wheel/thumb gesture. */
function scheduleLoadMore(el: HTMLElement) {
  cancelLoadMore();
  const source = captureAction();
  loadMoreTimer = window.setTimeout(() => {
    loadMoreTimer = 0;
    if (
      !source.current() ||
      commitListRef.value?.el !== el ||
      commitListRef.value.pointerDown ||
      !nearListBottom(el) ||
      pagingBlocked.value ||
      !log.truncated ||
      pagingButtonFocused(el)
    )
      return;
    void log.loadMore();
  }, 180);
}
onUnmounted(() => {
  cancelActionWaits();
  if (treeRaf) cancelAnimationFrame(treeRaf);
  treeRaf = 0;
  finishLayout();
  if (graphRaf) cancelAnimationFrame(graphRaf);
  graphRaf = 0;
  cancelLoadMore();
});

const scrollLeft = ref(0);
const graphPanel = ref<HTMLElement | null>(null);
const panelWidth = ref(720);
const graphOffset = ref(0);
// Reserve space for the message while preserving the graph's lane spacing.
const showGraphColumn = computed(() => listMode.value === "flat");
const graphColumnWidth = computed(() =>
  showGraphColumn.value
    ? Math.min(graphLayout.value.colPx, Math.max(100, Math.floor(panelWidth.value * 0.35)))
    : 0,
);
const graphMaxOffset = computed(() =>
  Math.max(0, graphLayout.value.colPx - graphColumnWidth.value),
);
const selectedGraphRow = computed(() =>
  showGraphColumn.value && log.selectedSha
    ? commitNavigation.value.positions.get(log.selectedSha)?.rowIndex
    : undefined,
);
const parentTrace = computed(() => {
  const index = selectedGraphRow.value;
  const cursor = graphCursor.value;
  if (index === undefined || !cursor || cursor.rows !== graphLayout.value.rows) return;
  return traceParents(cursor, index, commitNavigation.value.positions);
});
function traceForRow(index: number) {
  const trace = parentTrace.value;
  return trace && index >= trace.sourceRow && index <= trace.lastRow ? trace : undefined;
}
watch(graphPanel, (element, _, onCleanup) => {
  if (!element || typeof ResizeObserver === "undefined") return;
  const measure = () => {
    if (element.clientWidth) panelWidth.value = element.clientWidth;
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(element);
  onCleanup(() => observer.disconnect());
});
const laneWidth = 14;
const selectedSpan = computed(() => {
  const index = selectedGraphRow.value;
  if (index === undefined) return;
  const lane = graphLayout.value.rows[index]!.graph.lane;
  let left = lane;
  let right = lane;
  // Only follow rendered outgoing connections, never unrelated passing lines.
  for (const parent of parentTrace.value?.endByLane.keys() ?? []) {
    left = Math.min(left, parent);
    right = Math.max(right, parent);
  }
  const padding = 8;
  if ((right - left) * laneWidth + 2 * padding > graphColumnWidth.value) left = right = lane;
  const center = (n: number) => 6 + (n + 0.5) * laneWidth;
  return { left: center(left) - padding, right: center(right) + padding };
});

function revealSelectedGraphNode() {
  const span = selectedSpan.value;
  let offset = graphOffset.value;
  if (span) {
    offset = Math.max(span.right - graphColumnWidth.value, Math.min(offset, span.left));
  }
  graphOffset.value = Math.max(0, Math.min(graphMaxOffset.value, offset));
}
// Watch coordinates so an equivalent layout refresh preserves manual panning.
watch(
  [
    () => log.selectedSha,
    () => selectedSpan.value?.left,
    () => selectedSpan.value?.right,
    graphColumnWidth,
    graphMaxOffset,
  ],
  revealSelectedGraphNode,
);
const gridStyle = computed(() => {
  const graph = showGraphColumn.value ? `${graphColumnWidth.value}px ` : "";
  const message = showGraphColumn.value ? 140 : 160;
  const author = showAuthor.value ? Math.max(74, Math.min(props.standalone ? 105 : 124, Math.floor(panelWidth.value * 0.17))) : 0;
  // YYYY-MM-DD HH:mm takes 113px with the compact Windows font. Keep the
  // same extra room for the minutes in the header and the scrollable rows.
  const date = showDate.value ? (props.standalone ? 132 : 124) : 0;
  return {
    gridTemplateColumns: `${graph}minmax(${message}px, 1fr) ${author ? ` ${author}px` : ""}${date ? ` ${date}px` : ""}`,
    minWidth: `${graphColumnWidth.value + message + author + date + 16}px`,
  };
});

const indexLabel = computed(() => {
  const st = log.indexStatus;
  if (!st) return "";
  if (!st.ready) return t("log.indexEmpty");
  return t("log.indexed", { count: st.commitCount });
});

function visibleRefs(refs: string[], limit = Infinity) {
  if (log.showTagNames) return refs.length <= limit ? refs : refs.slice(0, limit);
  const names: string[] = [];
  for (const name of refs) {
    if (name.startsWith("tag:")) continue;
    names.push(name);
    if (names.length === limit) break;
  }
  return names;
}

// Build labels once per reference snapshot, outside the virtual row render path.
// A single bounded label also avoids one DOM element per ref when expanded.
const referenceLabels = computed(() => {
  const labels = new Map<string, { label: string; title: string; hidden: number }>();
  const commits =
    listMode.value === "flat"
      ? graphCommits.value
      : treeRows.value.flatMap((row) => (row.kind === "commit" ? [row.commit] : []));
  for (const commit of commits) {
    const refs = visibleRefs(commit.refs);
    if (!refs.length) continue;
    labels.set(commit.sha, {
      label: log.compactRefs ? refs[0]! : refs.join(", "),
      title: refs.join("\n"),
      hidden: log.compactRefs ? refs.length - 1 : 0,
    });
  }
  return labels;
});
const detailReferences = computed(() => {
  if (!log.details || log.details.sha !== log.selectedSha) return [];
  return currentCommitsBySha.value.get(log.details.sha)?.refs ?? [];
});

function mergeLabel(commit: LogCommit) {
  // Filtering and first-parent mode can hide every branch of a merge.
  if (commit.parents.length < 2) return;
  const count = new Set(commit.parents).size;
  return count > 1 ? t("log.mergeParents", { count }) : undefined;
}

function commitOptionAttrs(commit: LogCommit) {
  const [firstRef, secondRef, thirdRef] = visibleRefs(commit.refs, 3);
  const context = [commit.author, formatTime(commit.authorTime), firstRef, secondRef].filter(
    Boolean,
  );
  if (thirdRef) context.push(t("log.moreRefs"));
  const merge = mergeLabel(commit);
  if (merge) context.push(merge);
  if (isOpeningChanges(commit)) context.push(t("log.openingChanges"));
  if (listMode.value === "flat" && !log.showLongEdges) {
    const index = commitNavigation.value.positions.get(commit.sha)?.rowIndex;
    const count = index === undefined ? 0 : graphPresentation.value.collapsed[index]?.jumps.length;
    if (count) context.push(t("log.graphConnections", { count }));
  }
  return {
    "aria-current": commit.sha === log.selectedSha || undefined,
    "aria-busy": isOpeningChanges(commit),
    "aria-label": commit.subject.trim()
      ? `${commit.subject} (${commit.shortSha})`
      : commit.shortSha,
    "aria-description": context.join(", "),
  };
}

function displayedSelectionRange(anchor: string, target: string) {
  const { positions, shas } = commitNavigation.value;
  const start = positions.get(anchor)?.orderIndex;
  const end = positions.get(target)?.orderIndex;
  const current = currentCommitsBySha.value;
  if (start === undefined || end === undefined || !current.has(anchor)) return [target];
  const range: string[] = [];
  for (let index = Math.min(start, end); index <= Math.max(start, end); index++) {
    const sha = shas[index]!;
    if (current.has(sha)) range.push(sha);
  }
  return range;
}

async function selectCommit(sha: string, multi = false, range = false) {
  // A query can replace the store before the deferred graph/tree presentation.
  // Old rows must not restore removed selections or request their details.
  if (!currentCommitsBySha.value.has(sha)) return;
  const source = captureAction();
  try {
    if (range) {
      await waitForAction(log.select(sha, multi, range, displayedSelectionRange), source.current);
    } else {
      await waitForAction(log.select(sha, multi, range), source.current);
    }
  } catch (error) {
    if (source.current()) toast({ title: t("log.failed"), description: formatErrorMessage(error) });
  }
}

async function retryCommitDetails(event: MouseEvent) {
  const button = event.currentTarget;
  if (button instanceof HTMLElement && document.activeElement === button) {
    button.closest<HTMLElement>("[data-log-details-pane]")?.focus({ preventScroll: true });
  }
  const source = captureAction();
  try {
    await waitForAction(log.retryDetails(), source.current);
  } catch {
    // The current selection's persistent error and retry remain in the panel.
  }
}

function pageCommitIndex(sha: string, direction: 1 | -1) {
  const { shas, positions } = commitNavigation.value;
  const page = Math.max(1, Math.floor((commitListRef.value?.el?.clientHeight ?? 0) / rowHeight.value));
  const boundary = positions.get(sha)!.rowIndex + direction * page;
  let low = 0;
  let high = shas.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (positions.get(shas[mid]!)!.rowIndex < boundary) low = mid + 1;
    else high = mid;
  }
  // Group headings take up space but cannot be selected. Move past a heading
  // in the direction of travel, then let normal boundary clamping apply.
  return direction < 0 && positions.get(shas[low] ?? "")?.rowIndex !== boundary ? low - 1 : low;
}

// Index only as far as a child lookup needs. Immutable page snapshots can be
// collected as soon as the store and the deferred layout release them.
const childIndexes = new WeakMap<LogCommit[], { next: number; children: Map<string, string> }>();
function firstListedChild(commits: LogCommit[], parent: string) {
  let index = childIndexes.get(commits);
  if (!index) {
    index = { next: 0, children: new Map() };
    childIndexes.set(commits, index);
  }
  while (!index.children.has(parent) && index.next < commits.length) {
    const commit = commits[index.next++]!;
    for (const sha of commit.parents) {
      if (!index.children.has(sha)) index.children.set(sha, commit.sha);
    }
  }
  return index.children.get(parent);
}

function ignoresCommitKey(event: KeyboardEvent) {
  return (
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  );
}

function onSelectAllKey(event: KeyboardEvent, focusSha = log.selectedSha) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.altKey ||
    event.shiftKey ||
    !(event.ctrlKey || event.metaKey) ||
    (event.key.toLowerCase() !== "a" && event.code !== "KeyA")
  )
    return false;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) {
    const source = captureAction();
    void waitForAction(log.selectAll(commitNavigation.value.shas, focusSha), source.current).catch(
      (error) => {
        if (source.current())
          toast({ title: t("log.failed"), description: formatErrorMessage(error) });
      },
    );
  }
  return true;
}

async function onCommitKeydown(sha: string, event: KeyboardEvent) {
  if (!currentCommitsBySha.value.has(sha)) return;
  if (onSelectAllKey(event, sha)) return;
  if (ignoresCommitKey(event)) return;
  const source = captureAction();
  const navigation = commitNavigation.value;
  const displayedCommits = listMode.value === "flat" ? graphCommits.value : log.commits;
  const position = navigation.positions.get(sha);
  if (!position) return;
  if ((event.key === "F10" && event.shiftKey) || (event.key === "ContextMenu" && !event.shiftKey)) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat && event.currentTarget instanceof HTMLElement) {
      const rect = event.currentTarget.getBoundingClientRect();
      if (!selectedSet.value.has(sha)) void selectCommit(sha);
      openContext(sha, rect.left + 8, rect.bottom);
    }
    return;
  }
  const focusOrigin = document.activeElement;
  const port = commitListRef.value?.el;
  // Layout or a remote parent lookup can finish after focus has moved to an
  // input/menu. Only the original focus or VirtualList's recycling fallback owns it.
  const ownsFocus = () => document.activeElement === focusOrigin || document.activeElement === port;
  let targetIndex = position.orderIndex;
  let targetSha: string | undefined;
  if (event.key === "ArrowDown") targetIndex++;
  else if (event.key === "ArrowUp") targetIndex--;
  else if (event.key === "Home") targetIndex = 0;
  else if (event.key === "End") targetIndex = navigation.shas.length - 1;
  else if (event.key === "PageDown") targetIndex = pageCommitIndex(sha, 1);
  else if (event.key === "PageUp") targetIndex = pageCommitIndex(sha, -1);
  else if (event.key === "ArrowLeft") {
    const commit =
      listMode.value === "flat" ? displayedCommits[position.rowIndex] : currentCommitsBySha.value.get(sha);
    const parent = commit?.parents[0];
    if (!parent) return;
    event.preventDefault();
    if (!currentCommitsBySha.value.has(parent)) {
      try {
        const selected = await waitForAction(log.goToHashOrRef(parent), source.current);
        if (!source.current() || selected !== parent) return;
        // The navigation already selected the parent and started its details.
        await scrollToCommit(parent, undefined, true, ownsFocus);
        return;
      } catch (error) {
        if (source.current())
          toast({ title: t("log.failed"), description: formatErrorMessage(error) });
        return;
      }
    }
    targetSha = parent;
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    targetSha = firstListedChild(displayedCommits, sha);
    if (!targetSha) return;
  } else if (event.key === "Enter") {
    event.preventDefault();
    if (!event.repeat && !event.shiftKey) await openCommitChanges(sha);
    return;
  } else return;
  event.preventDefault();
  targetSha ??= navigation.shas[Math.max(0, Math.min(navigation.shas.length - 1, targetIndex))];
  if (!targetSha) return;
  void selectCommit(targetSha, false, event.shiftKey);
  await scrollToCommit(targetSha, undefined, true, ownsFocus);
}

async function scrollToCommit(
  sha: string,
  align?: "nearest" | "center",
  focus = false,
  ownsFocus: () => boolean = () => true,
) {
  const source = captureAction();
  await waitForLayout(source.current);
  if (!source.current() || log.selectedSha !== sha) return;
  const position = commitNavigation.value.positions.get(sha);
  if (!position) return;
  // Scrolling can recycle the newly focused row before the post-render focus check.
  if (focus && commitListRef.value?.el?.contains(document.activeElement) && !ownsFocus()) return;
  if (align) commitListRef.value?.scrollToIndex?.(position.rowIndex, align);
  else commitListRef.value?.scrollToIndex?.(position.rowIndex);
  if (focus) {
    await nextTick();
    if (!source.current() || log.selectedSha !== sha || !ownsFocus()) return;
    commitListRef.value?.el
      ?.querySelector<HTMLElement>('[role="option"][tabindex="0"]')
      ?.focus({ preventScroll: true });
  }
}

async function waitForLayout(current: () => boolean) {
  await nextTick();
  // Navigation must target the same deferred rows that the user will see.
  // Wait on the existing job without building a second graph on the input path.
  while (current() && (listMode.value === "tree" ? treeRaf : graphRaf)) {
    await new Promise<void>((resolve) => layoutWaiters.add(resolve));
    await nextTick();
  }
}

function onInputEnter(event: KeyboardEvent, action: () => Promise<void>) {
  // Candidate confirmation and held keys must not publish drafts or navigate.
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.repeat ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;
  event.preventDefault();
  void action();
}

async function applySearch() {
  closeToolbar(true);
  applyText();
  await reloadFilters();
}

function changeToolbarFilters(patch: Partial<LogFilters>) {
  closeToolbar();
  log.filters = { ...log.filters, ...patch };
  void reloadFilters();
}
function restoreToolbarFilters(snapshot: LogFilters) {
  closeToolbar();
  log.filters = JSON.parse(JSON.stringify(snapshot)) as LogFilters;
  void reloadFilters();
}

function retrySearch() {
  // The error panel disappears on retry. Keep keyboard focus in a stable
  // input so the user can continue correcting the query while it is loading.
  textInput.value?.focus({ preventScroll: true });
  void applySearch();
}

type QueryButton = "apply" | "refresh" | "clear" | "latest";
const pendingQuery = shallowRef<{ button: QueryButton; done: Promise<void> }>();
const busyButton = computed(() => log.loading ? pendingQuery.value?.button ?? "apply" : null);
// A changed filter invalidates the store request synchronously, even if the
// next query starts in the same Vue tick. Never join that obsolete UI wait.
watch(() => log.loading, (loading) => {
  if (!loading) pendingQuery.value = undefined;
}, { flush: "sync" });

function reloadFilters(button: QueryButton = "apply") {
  const pending = pendingQuery.value;
  if (pending && log.loading) {
    // Share the completion and its single scroll, just as the store shares the read.
    if (pending.button !== button) pendingQuery.value = { button, done: pending.done };
    return pending.done;
  }
  const done = readFilters().finally(() => {
    if (pendingQuery.value?.done === done) pendingQuery.value = undefined;
  });
  if (log.loading) pendingQuery.value = { button, done };
  return done;
}

async function readFilters() {
  const source = captureAction();
  const queryCurrent = await waitForAction(log.applyFilters(), source.current);
  if (!queryCurrent || !source.current()) return;
  const current = () => source.current() && queryCurrent();
  await waitForLayout(current);
  if (!current()) return;
  commitListRef.value?.scrollToIndex?.(0);
}

function removeFilter(key: string, event: MouseEvent) {
  const button = event.currentTarget;
  if (button instanceof HTMLButtonElement && document.activeElement === button) {
    const neighbor = button.nextElementSibling ?? button.previousElementSibling;
    const target = neighbor instanceof HTMLButtonElement ? neighbor : textInput.value;
    target?.focus({ preventScroll: true });
  }
  log.clearFilter(key);
  void reloadFilters();
}

async function clearSearch() {
  log.clearAllFilters();
  // Reload the cleared store directly. The draft watcher runs on the next
  // Vue tick, so applying drafts here would restore the previous filters.
  await reloadFilters("clear");
}

async function goToCommit(reveal = false, revision?: string) {
  if (log.locating && !revision) return;
  const source = captureAction();
  try {
    const selected = await waitForAction(
      reveal ? log.revealNavigationTarget() : revision ? log.goToHashOrRef(revision) : log.goToHashOrRef(),
      source.current,
    );
    if (!source.current() || !selected) return;
    await scrollToCommit(selected, "center");
  } catch (error) {
    if (source.current()) toast({ title: t("log.failed"), description: formatErrorMessage(error) });
  }
}

const commitListRef = ref<{
  el?: HTMLElement;
  pointerDown?: boolean;
  isIndexInViewport?: (index: number) => boolean;
  scrollToIndex: (index: number, align?: "nearest" | "center") => void;
} | null>(null);
const newerControls = ref<HTMLDivElement | null>(null);
const showNewer = computed(() => log.startOffset > 0);
const showLoadMore = computed(() => log.truncated || log.loadingMore);
const pagingBlocked = computed(
  () => log.loading || log.loadingPrevious || log.loadingMore || log.locating,
);
watch(showNewer, (visible) => {
  if (!visible && newerControls.value?.contains(document.activeElement)) {
    commitListRef.value?.el?.focus({ preventScroll: true });
  }
});
function pagingButtonFocused(port: HTMLElement) {
  const active = document.activeElement;
  return !!active?.hasAttribute("data-log-load-more") && port.contains(active);
}
watch([showLoadMore, () => log.commits.length], ([visible, count], [, previousCount]) => {
  // The footer disappears or moves to the end of the newly appended page.
  // Keep keyboard focus at the reader's current position in either case.
  const port = commitListRef.value?.el;
  if ((!visible || count > previousCount) && port && pagingButtonFocused(port)) {
    port.focus({ preventScroll: true });
  }
});
function requestOlderPage() {
  if (pagingBlocked.value) return;
  cancelLoadMore();
  void log.loadMore();
}
const commitTabSha = computed(() => log.selectedSha ?? commitNavigation.value.shas[0]);
const commitTabRowInViewport = computed(() => {
  const position = commitNavigation.value.positions.get(commitTabSha.value ?? "");
  return !!position && !!commitListRef.value?.isIndexInViewport?.(position.rowIndex);
});

function commitMenuFocusTarget(menu: LogMenuTarget) {
  if (!menu.current()) return null;
  return commitFocusTarget(menu.sha);
}

function commitFocusTarget(sha: string | null) {
  const port = commitListRef.value?.el;
  if (!port || !sha) return port ?? null;
  return (
    Array.from(port.querySelectorAll<HTMLElement>("[data-commit-sha]")).find(
      (row) => row.dataset.commitSha === sha,
    ) ?? port
  );
}

function onCommitListKeydown(event: KeyboardEvent) {
  if (event.target !== commitListRef.value?.el) return;
  if (onSelectAllKey(event)) return;
  // Virtualization can return focus to the scrollport after the original menu
  // row leaves the visible window. Navigation still follows the selected SHA.
  const sha = log.selectedSha;
  if (sha && commitNavigation.value.positions.has(sha)) {
    void onCommitKeydown(sha, event);
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    if (ignoresCommitKey(event)) return;
    const target =
      event.key === "ArrowDown"
        ? commitNavigation.value.shas[0]
        : commitNavigation.value.shas.at(-1);
    if (!target) return;
    event.preventDefault();
    const origin = document.activeElement;
    const port = commitListRef.value?.el;
    void selectCommit(target, false, event.shiftKey);
    void scrollToCommit(
      target,
      undefined,
      true,
      () => document.activeElement === origin || document.activeElement === port,
    );
  } else if (event.key === "Home" || event.key === "End") {
    const first = commitNavigation.value.shas[0];
    if (first) void onCommitKeydown(first, event);
  }
}

function onListScroll(e: Event) {
  const el = e.target as HTMLElement;
  if (!el) return;
  scrollLeft.value = el.scrollLeft;
  // Defer load-more while the scrollbar thumb is being dragged — appending
  // rows mid-drag changes scrollHeight and makes the thumb jam (GIT-40).
  if (commitListRef.value?.pointerDown || !log.truncated || pagingBlocked.value || !nearListBottom(el)) {
    cancelLoadMore();
    return;
  }
  scheduleLoadMore(el);
}

function onCommitClick(sha: string, e: MouseEvent) {
  const multi = e.metaKey || e.ctrlKey;
  if (showGraphColumn.value && sha === log.selectedSha && !multi && !e.shiftKey) {
    revealSelectedGraphNode();
  }
  // Both presses of a double-click focus the button, but only the first toggles it.
  const toggle = multi && !e.shiftKey;
  if (!toggle || e.detail <= 1) void selectCommit(sha, multi, e.shiftKey);
  if (toggle && e.currentTarget === document.activeElement && !selectedSet.value.has(sha)) {
    // Selection changes synchronously, ahead of details. Don't focus an overscan
    // row or scroll away from the user's last click to follow an offscreen SHA.
    commitFocusTarget(commitTabRowInViewport.value ? log.selectedSha : null)?.focus({
      preventScroll: true,
    });
  }
}

function onCommitContext(sha: string, e: MouseEvent) {
  markContextHandled(e);
  if (!selectedSet.value.has(sha)) void selectCommit(sha);
  openContext(sha, e.clientX, e.clientY);
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-sidebar" @click="closeMenus(); closeToolbar()">
    <EmptyState
      v-if="!workspace.isRepo"
      :title="t('log.noRepoTitle')"
      :description="t('log.noRepoHint')"
    />
    <template v-else>
      <Splitpanes class="min-h-0 flex-1" :class="{ 'repo-history': standalone }" data-log-layout>
        <Pane v-if="!standalone" :size="23" min-size="12" max-size="36" data-log-branches>
          <BranchesPane />
        </Pane>
        <Pane :size="standalone ? (showInspector ? 69 : 100) : (showInspector ? 50 : 77)" min-size="30" data-log-history class="relative flex min-h-0 flex-col">
          <HistoryHeader v-if="standalone" />
          <div data-log-filter-bar class="log-toolbar" role="toolbar" :aria-label="t('log.filters')" @click.stop>
            <div class="log-search">
              <Search class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <input ref="textInput" v-model="textDraft" :placeholder="t('log.searchPlaceholder')"
                :aria-label="t('log.searchPlaceholder')" @keydown.enter="onInputEnter($event, submitText)" />
              <button type="button" class="log-icon" title="Regex" aria-label="Regex" :aria-pressed="!!log.filters.regex" @click="toggleSearchFlag('regex')"><Regex class="size-3.5" /></button>
              <button type="button" class="log-icon" :title="t('log.matchCase')" :aria-label="t('log.matchCase')" :aria-pressed="!!log.filters.matchCase" @click="toggleSearchFlag('matchCase')"><CaseSensitive class="size-3.5" /></button>
            </div>
            <LogToolbarFilters :filters="log.filters" :commits="log.commits" @change="changeToolbarFilters" @restore="restoreToolbarFilters" />
            <div class="log-tools">
              <button class="log-icon" type="button" :title="t('log.applyTip')" :aria-busy="busyButton === 'apply'" @click="applySearch">
                <LoaderCircle v-if="busyButton === 'apply'" class="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" /><Check v-else class="size-3.5" />
                <span class="sr-only">{{ t('common.apply') }}</span>
              </button>
              <button class="log-icon" type="button" :title="t('log.clearTip')" :aria-busy="busyButton === 'clear'" @click="clearSearch">
                <LoaderCircle v-if="busyButton === 'clear'" class="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" /><X v-else class="size-3.5" />
                <span class="sr-only">{{ t('log.clear') }}</span>
              </button>
              <button class="log-icon" type="button" :title="t('log.refreshHistory')" :aria-busy="busyButton === 'refresh'" @click="reloadFilters('refresh')">
                <LoaderCircle v-if="busyButton === 'refresh'" class="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" /><RefreshCw v-else class="size-3.5" />
                <span class="sr-only">{{ t('log.refreshHistory') }}</span>
              </button>
              <button class="log-icon" type="button" :title="t('actions.cherryPick')" :aria-label="t('actions.cherryPick')" :disabled="!canCherryPick" @click="cherryPickSelection"><Cherry class="size-3.5" /></button>
              <button class="log-icon" type="button" :title="t('log.graphTip')" :aria-expanded="log.showGraphOptions" @click="toggleOptions('graph')"><ArrowDownWideNarrow class="size-3.5" /><span class="sr-only">{{ t('log.graph') }}</span></button>
              <button class="log-icon" type="button" :title="t('log.viewOptions')" :aria-expanded="showViewOptions" @click="toggleOptions('view')"><Eye class="size-3.5" /><span class="sr-only">{{ t('log.viewOptions') }}</span></button>
              <button class="log-icon" type="button" :title="[t('log.rebuildIndexTip'), indexLabel].filter(Boolean).join(' · ')" :disabled="log.rebuildingIndex" :aria-busy="log.rebuildingIndex" @click="log.rebuildIndex()">
                <LoaderCircle v-if="log.rebuildingIndex" class="size-3.5 animate-spin motion-reduce:animate-none" /><Database v-else class="size-3.5" />
                <span class="sr-only">{{ log.rebuildingIndex ? t('log.rebuildingIndex') : t('log.rebuildIndex') }}</span>
              </button>
              <button class="log-icon" data-log-locate type="button" :title="t('log.goToPlaceholder')" :aria-expanded="toolbarFilter === 'locate'" @click="openToolbar('locate', $event)"><Search class="size-3.5" /><span class="sr-only">{{ t('log.goToPlaceholder') }}</span></button>
            </div>
          </div>
          <div ref="filterPanel" v-show="toolbarFilter" class="log-filter-popup" @click.stop @keydown.esc.stop="closeToolbar(true)" @focusout="(event) => { if (event.relatedTarget && !filterPanel?.contains(event.relatedTarget as Node) && filterButton !== event.relatedTarget) closeToolbar(); }">
            <label v-show="toolbarFilter === 'locate'" data-log-field="locate">
              {{ t('log.goToPlaceholder') }}
              <span v-if="log.locating" role="status" class="sr-only">{{ t('log.locating') }}</span><input v-model="log.goToInput" :placeholder="t('log.goToPlaceholder')" :readonly="log.locating" :aria-busy="log.locating" @keydown.enter="onInputEnter($event, goToCommit)" />
            </label>
          </div>

          <div
            v-if="log.showGraphOptions || showViewOptions"
            class="flex flex-wrap items-center gap-2 border-b px-2 py-1 text-[11px]"
          >
            <template v-if="log.showGraphOptions">
            <label class="flex items-center gap-1">
              {{ t("log.sort") }}
              <Select
                :model-value="log.filters.order ?? 'date'"
                @update:model-value="
                  (v) => {
                    log.setOrder(String(v ?? 'date') as 'date' | 'topo');
                    applySearch();
                  }
                "
              >
                <SelectTrigger class="h-6 w-auto min-w-[6rem] text-[11px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="date">{{ t("log.sortDate") }}</SelectItem>
                  <SelectItem value="topo">{{ t("log.sortTopo") }}</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label class="flex items-center gap-1">
              <input
                type="checkbox"
                :checked="!!log.filters.firstParent"
                @change="
                  log.toggleFirstParent();
                  applySearch();
                "
              />
              {{ t("log.firstParent") }}
            </label>
            <label class="flex items-center gap-1">
              <input
                type="checkbox"
                :checked="!!log.filters.noMerges"
                @change="
                  log.toggleNoMerges();
                  applySearch();
                "
              />
              {{ t("log.noMerges") }}
            </label>
            </template>
            <template v-else>
            <label class="flex items-center gap-1"><input v-model="showInspector" type="checkbox" />{{ t("log.viewDetails") }}</label>
            <label class="flex items-center gap-1"><input v-model="showAuthor" type="checkbox" />{{ t("log.author") }}</label>
            <label class="flex items-center gap-1"><input v-model="showDate" type="checkbox" />{{ t("log.dateFilter") }}</label>
            <label class="flex items-center gap-1"><input v-model="showHash" type="checkbox" />{{ t("log.hash") }}</label>
            <label class="flex items-center gap-1"><input v-model="refsOnLeft" type="checkbox" />{{ t("log.refsOnLeft") }}</label>
            <label class="flex items-center gap-1">
              <input v-model="log.compactRefs" type="checkbox" />
              {{ t("log.compactRefs") }}
            </label>
            <label class="flex items-center gap-1">
              <input v-model="log.showTagNames" type="checkbox" />
              {{ t("log.tagNames") }}
            </label>
            <label class="flex items-center gap-1">
              <input v-model="showCurrentBranch" type="checkbox" /> {{ t('log.highlightCurrentBranch') }}
            </label>
            <label class="flex items-center gap-1" :title="t('log.longEdgesTip')">
              <input v-model="log.showLongEdges" type="checkbox" />
              {{ t("log.showLongEdges") }}
            </label>
            </template>
          </div>
          <!-- Keep history feedback inside this pane so branch targets stay under the pointer. -->
          <div
            v-if="log.activeFilterChips.length"
            class="flex shrink-0 flex-wrap gap-1 border-b px-2 py-1"
          >
            <button
              v-for="chip in log.activeFilterChips"
              :key="chip.key"
              type="button"
              class="inline-flex max-w-full items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 text-[10px] hover:bg-accent"
              :aria-label="t('log.removeFilter', { filter: chip.label })"
              :title="t('log.removeFilter', { filter: chip.label })"
              @click="removeFilter(chip.key, $event)"
            >
              <span class="truncate">{{ chip.label }}</span> <span aria-hidden="true" class="shrink-0">×</span>
            </button>
          </div>

          <div
            v-if="log.navigationMiss"
            role="status"
            class="flex shrink-0 flex-wrap items-center gap-2 border-b px-2 py-1 text-xs"
          >
            <span>{{
              t("log.commitOutsideHistory", { sha: log.navigationMiss.slice(0, 7) })
            }}</span>
            <button
              v-if="log.activeFilterChips.length"
              type="button"
              class="text-accent-ink hover:underline"
              @click="goToCommit(true)"
            >
              {{ t("log.clearAndGo") }}
            </button>
          </div>

          <ErrorState v-if="log.error" role="alert" :title="t('log.failed')" :message="log.error">
            <Button size="xs" variant="outline" @click="retrySearch">
              {{ t("log.retryLoadMore") }}
            </Button>
          </ErrorState>
          <EmptyState
            v-else-if="!log.loading && !log.commits.length"
            :title="t('log.noMatchesTitle')"
            :description="t('log.noMatchesHint')"
          />
          <div v-else ref="graphPanel" class="flex min-h-0 flex-1 flex-col" :aria-busy="log.loading">
            <div class="shrink-0 overflow-hidden">
              <div
                class="grid h-7 shrink-0 items-center border-b bg-sidebar px-2 text-[11px] text-muted-foreground"
                :style="[gridStyle, { transform: `translateX(${-scrollLeft}px)` }]"
              >
                <span v-if="showGraphColumn" class="flex min-w-0 items-center gap-2 pr-3">
                  <span>{{ t("log.colGraph") }}</span>
                  <input
                    v-if="graphMaxOffset > 0"
                    v-model.number="graphOffset"
                    type="range"
                    min="0"
                    :max="graphMaxOffset"
                    step="1"
                    :aria-label="t('log.panGraph')"
                    :title="t('log.panGraph')"
                    class="h-4 min-w-0 flex-1 accent-primary"
                  />
                </span>
                <span>{{ t("log.colMessage") }}</span>
                <span v-if="showAuthor">{{ t("log.colAuthor") }}</span>
                <span v-if="showDate">{{ t("log.colDate") }}</span>
              </div>
            </div>
            <div
              v-if="showNewer"
              ref="newerControls"
              class="flex h-8 shrink-0 items-center justify-center gap-1 border-b text-xs text-muted-foreground"
            >
              <button
                type="button"
                class="inline-grid h-6 min-w-0 items-center rounded px-2 transition-colors focus-visible:outline-ring motion-reduce:transition-none"
                :class="pagingBlocked ? 'cursor-default' : 'hover:bg-hover-surface hover:text-foreground'"
                :aria-disabled="pagingBlocked"
                :aria-busy="log.loadingPrevious"
                :title="t('log.loadNewer')"
                @click="!pagingBlocked && log.loadPrevious()"
              >
                <span
                  class="col-start-1 row-start-1 flex min-w-0 items-center justify-center gap-1"
                  :class="{ invisible: log.loadingPrevious }"
                  :aria-hidden="log.loadingPrevious"
                >
                  <ChevronUp class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span class="truncate">{{ t("log.loadNewer") }}</span>
                </span>
                <span
                  v-if="log.loadingPrevious"
                  class="col-start-1 row-start-1 flex min-w-0 items-center justify-center gap-1"
                >
                  <LoaderCircle
                    class="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span class="truncate">{{ t("log.loadingMore") }}</span>
                </span>
              </button>
              <button
                type="button"
                class="h-6 min-w-0 truncate rounded px-2 transition-colors hover:bg-hover-surface hover:text-foreground focus-visible:outline-ring motion-reduce:transition-none"
                :title="t('log.backToLatest')"
                :aria-busy="busyButton === 'latest'"
                @click="reloadFilters('latest')"
              >
                <LoaderCircle v-if="busyButton === 'latest'" class="inline-block size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                <ArrowUpToLine v-else class="inline-block size-3.5" aria-hidden="true" />
                {{ t("log.backToLatest") }}
              </button>
            </div>
            <VirtualList
              v-if="listMode === 'flat'"
              ref="commitListRef"
              :items="graphCommits"
              :item-height="rowHeight"
              :get-key="(c) => c.sha"
              preserve-scroll-anchor
              recycle-keys
              :scroll-tabindex="commitTabRowInViewport ? -1 : 0"
              scroll-role="listbox"
              scroll-multiselectable
              :scroll-label="t('toolWindows.log')"
              @scroll="onListScroll"
              @keydown="onCommitListKeydown"
            >
              <template #default="{ item: c, index: idx }">
                <button
                  type="button"
                  class="grid h-full w-full select-none items-center px-2 text-left text-[12.5px] outline-none transition-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [contain:layout_paint]"
                  role="option"
                  :data-commit-sha="c.sha"
                  v-bind="commitOptionAttrs(c)"
                  :aria-selected="selectedSet.has(c.sha)"
                  :data-current-branch="currentBranch.has(c.sha) || undefined"
                  :tabindex="commitTabRowInViewport && commitTabSha === c.sha ? 0 : -1"
                  @keydown="onCommitKeydown(c.sha, $event)"
                  :style="gridStyle"
                  :class="
                    selectedSet.has(c.sha)
                      ? 'bg-selection text-selection-foreground'
                      : 'hover:bg-hover-surface'
                  "
                  @click="onCommitClick(c.sha, $event)"
                  @dblclick.left.exact="openCommitChanges(c.sha)"
                  @contextmenu="onCommitContext(c.sha, $event)"
                >
                  <span class="flex h-full min-w-0 items-center justify-start overflow-hidden">
                    <CommitGraphCell
                      v-if="graphLayout.rows[idx]"
                      :graph="graphLayout.rows[idx]!.graph"
                      :row-height="rowHeight"
                      :row-index="idx"
                      :current="idx === selectedGraphRow"
                      :trace="traceForRow(idx)"
                      :edge-colors="graphLayout.rows[idx]!.edgeColors"
                      :incoming="graphLayout.rows[idx]!.incoming"
                      :hidden-parents="graphLayout.rows[idx]!.hiddenParents"
                      :max-lane="graphLayout.maxLane"
                      :lane-labels="graphLayout.rows[idx]!.laneLabels"
                      :node-label="graphLayout.rows[idx]!.nodeLabel"
                      :merge-label="mergeLabel(c)"
                      :lane-width="laneWidth"
                      :viewport-left="graphOffset"
                      :viewport-width="graphColumnWidth"
                      :collapsed="graphPresentation.collapsed[idx]"
                      v-bind="{ onJump: graphRowJump(idx) }"
                      :style="{ transform: `translateX(${-graphOffset}px)` }"
                    />
                  </span>
                  <span class="relative flex min-w-0 items-center gap-1 truncate pr-5">
                    <LoaderCircle
                      v-if="isOpeningChanges(c)"
                      class="absolute right-1 h-3 w-3 animate-spin motion-reduce:animate-none"
                      :title="t('log.openingChanges')"
                      aria-hidden="true"
                    />
                    <span
                      v-if="referenceLabels.has(c.sha)"
                      data-log-refs
                      :class="!refsOnLeft && 'order-last'"
                      class="flex min-w-0 max-w-[45%] shrink-0 items-center gap-1 text-[10px] text-foreground"
                      :title="referenceLabels.get(c.sha)?.title"
                      aria-hidden="true"
                    >
                      <span class="min-w-0 truncate rounded-sm bg-muted px-1">{{
                        referenceLabels.get(c.sha)?.label
                      }}</span>
                      <span
                        v-if="referenceLabels.get(c.sha)?.hidden"
                        data-log-ref-count
                        class="shrink-0 rounded-sm bg-muted px-1"
                        >+{{ referenceLabels.get(c.sha)?.hidden }}</span
                      >
                    </span>
                    <span v-if="syncMarkers?.has(c.sha)" class="shrink-0 font-semibold"
                      :class="syncMarkers.get(c.sha) === 'outgoing' ? 'text-success' : 'text-info'"
                      :title="t('repoNav.' + syncMarkers.get(c.sha))"
                      :aria-label="t('repoNav.' + syncMarkers.get(c.sha))">
                      {{ syncMarkers.get(c.sha) === 'outgoing' ? '↑' : '↓' }}
                    </span>
                    <span data-log-subject class="min-w-0 flex-1 truncate" :title="c.subject">{{
                      c.subject
                    }}</span>
                    <span v-if="showHash" class="shrink-0 font-mono text-muted-foreground" :title="c.sha">{{ c.shortSha }}</span>
                  </span>
                  <span v-if="showAuthor" class="truncate pr-2 text-muted-foreground" :title="c.author">{{
                    c.author
                  }}</span>
                  <span
                    v-if="showDate"
                    class="truncate tabular-nums text-muted-foreground"
                    :title="showDate ? formatTime(c.authorTime) : undefined"
                    >{{ showDate ? formatTime(c.authorTime, "compact") : "" }}</span
                  >
                </button>
              </template>
              <template #scroll-footer>
                <LogLoadMore v-if="showLoadMore" :busy="log.loadingMore" :blocked="pagingBlocked" @load="requestOlderPage" />
              </template>
            </VirtualList>
            <VirtualList
              v-else
              ref="commitListRef"
              :items="treeRows"
              :item-height="rowHeight"
              :get-key="logTreeRowKey"
              preserve-scroll-anchor
              recycle-keys
              :scroll-tabindex="commitTabRowInViewport ? -1 : 0"
              scroll-role="listbox"
              scroll-multiselectable
              :scroll-label="t('toolWindows.log')"
              @scroll="onListScroll"
              @keydown="onCommitListKeydown"
            >
              <template #default="{ item: row }">
                <div
                  v-if="row.kind === 'branch'"
                  class="flex h-full items-center px-2 text-[11px] font-medium text-accent-ink [contain:layout_paint]"
                >
                  {{ row.name }}
                </div>
                <button
                  v-else
                  type="button"
                  class="grid h-full w-full select-none items-center px-2 text-left text-[12.5px] outline-none transition-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [contain:layout_paint]"
                  role="option"
                  :data-commit-sha="row.commit.sha"
                  v-bind="commitOptionAttrs(row.commit)"
                  :aria-selected="selectedSet.has(row.commit.sha)"
                  :data-current-branch="currentBranch.has(row.commit.sha) || undefined"
                  :tabindex="commitTabRowInViewport && commitTabSha === row.commit.sha ? 0 : -1"
                  @keydown="onCommitKeydown(row.commit.sha, $event)"
                  :style="gridStyle"
                  :class="
                    selectedSet.has(row.commit.sha)
                      ? 'bg-selection text-selection-foreground'
                      : 'hover:bg-hover-surface'
                  "
                  @click="onCommitClick(row.commit.sha, $event)"
                  @dblclick.left.exact="openCommitChanges(row.commit.sha)"
                  @contextmenu="onCommitContext(row.commit.sha, $event)"
                >
                  <span
                    class="relative flex min-w-0 items-center gap-1 truncate pr-5"
                    :style="{ paddingLeft: `${row.depth * 12}px` }"
                  >
                    <LoaderCircle
                      v-if="isOpeningChanges(row.commit)"
                      class="absolute right-1 h-3 w-3 animate-spin motion-reduce:animate-none"
                      :title="t('log.openingChanges')"
                      aria-hidden="true"
                    />
                    <span
                      v-if="referenceLabels.has(row.commit.sha)"
                      data-log-refs
                      :class="!refsOnLeft && 'order-last'"
                      class="flex min-w-0 max-w-[45%] shrink-0 items-center gap-1 text-[10px] text-foreground"
                      :title="referenceLabels.get(row.commit.sha)?.title"
                      aria-hidden="true"
                    >
                      <span class="min-w-0 truncate rounded-sm bg-muted px-1">{{
                        referenceLabels.get(row.commit.sha)?.label
                      }}</span>
                      <span
                        v-if="referenceLabels.get(row.commit.sha)?.hidden"
                        data-log-ref-count
                        class="shrink-0 rounded-sm bg-muted px-1"
                        >+{{ referenceLabels.get(row.commit.sha)?.hidden }}</span
                      >
                    </span>
                    <span v-if="syncMarkers?.has(row.commit.sha)" class="shrink-0 font-semibold"
                      :class="syncMarkers.get(row.commit.sha) === 'outgoing' ? 'text-success' : 'text-info'"
                      :title="t('repoNav.' + syncMarkers.get(row.commit.sha))"
                      :aria-label="t('repoNav.' + syncMarkers.get(row.commit.sha))">
                      {{ syncMarkers.get(row.commit.sha) === 'outgoing' ? '↑' : '↓' }}
                    </span>
                    <span
                      data-log-subject
                      class="min-w-0 flex-1 truncate"
                      :title="row.commit.subject"
                      >{{ row.commit.subject }}</span>
                    <span v-if="showHash" class="shrink-0 font-mono text-muted-foreground" :title="row.commit.sha">{{ row.commit.shortSha }}</span>
                  </span>
                  <span
                    v-if="showAuthor"
                    class="truncate pr-2 text-muted-foreground"
                    :title="row.commit.author"
                    >{{ row.commit.author }}</span
                  >
                  <span
                    v-if="showDate"
                    class="truncate tabular-nums text-muted-foreground"
                    :title="showDate ? formatTime(row.commit.authorTime) : undefined"
                    >{{ showDate ? formatTime(row.commit.authorTime, "compact") : "" }}</span
                  >
                </button>
              </template>
              <template #scroll-footer>
                <LogLoadMore v-if="showLoadMore" :busy="log.loadingMore" :blocked="pagingBlocked" @load="requestOlderPage" />
              </template>
            </VirtualList>
          </div>

          <div
            v-if="log.loading"
            role="status"
            class="pointer-events-none absolute bottom-2 right-2 z-10 flex max-w-[calc(100%-1rem)] items-center gap-2 rounded-md border bg-background px-2 py-1 text-xs text-muted-foreground shadow-sm"
          >
            <LoaderCircle
              class="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
            {{ t("log.loadingHistory") }}
          </div>
        </Pane>
        <Pane v-if="showInspector" :size="standalone ? 31 : 27" min-size="20" data-log-inspector>
          <Splitpanes horizontal class="h-full" data-log-inspector-layout>
            <Pane :size="58" min-size="20">
              <div class="flex h-full min-h-0 flex-col" :aria-busy="log.detailsLoading">
                <div
                  class="flex min-h-8 items-center justify-between bg-sidebar px-2 py-1 text-[11px] font-medium"
                >
                  <span class="flex min-w-0 items-center gap-1.5">
                    <span class="truncate">{{ t("log.changedFiles") }}</span>
                    <span v-if="fileList" class="tabular-nums text-muted-foreground">
                      {{ fileList.files.length }}
                    </span>
                  </span>
                  <FileListModeButton preference="logChangedFilesListMode" compact />
                </div>
                <div
                  v-if="log.detailsLoading"
                  role="status"
                  class="flex items-center gap-2 p-2 text-xs text-muted-foreground"
                >
                  <LoaderCircle
                    class="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  {{ t("log.loadingDetails", { sha: log.selectedSha?.slice(0, 7) ?? "" }) }}
                </div>
                <PathTreeList
                  v-for="source in fileList ? [fileList] : []"
                  :key="source.id"
                  :files="source.files"
                  :mode="changedFilesListMode"
                  vcs-style
                  :selected-path="selectedFile?.path"
                  @select="(file) => selectFile(source, file)"
                  :status-class="(f: ChangedFile) => statusClass(mapStatus(f.status))"
                  :empty-text="t('log.noChangedFiles')"
                  @open="(file) => openChangedFile(source, file)"
                  @context="(payload) => onFileContext(source, payload)"
                />
              </div>
            </Pane>
            <Pane
              :size="42"
              min-size="20"
              data-log-details-pane
              tabindex="-1"
              role="region"
              :aria-label="t('log.commitDetails')"
              :aria-busy="log.detailsLoading"
            >
              <div
                v-if="log.detailsError"
                role="alert"
                class="h-full overflow-auto p-2 text-xs"
              >
                <p class="font-medium text-destructive">{{ t("log.detailsFailed") }}</p>
                <p class="mt-1 break-words whitespace-pre-wrap text-muted-foreground">
                  {{ log.detailsError }}
                </p>
                <Button size="xs" variant="outline" class="mt-2" @click="retryCommitDetails">
                  {{ t("log.retryLoadMore") }}
                </Button>
              </div>
              <div
                v-else-if="log.details"
                data-log-details
                class="h-full min-w-0 overflow-auto p-2 text-[12px] [overflow-wrap:anywhere]"
              >
                <h2 v-if="standalone" class="mb-3 text-[11px] font-medium text-muted-foreground">{{ t("log.commitDetails") }}</h2>
                <div class="font-semibold">{{ log.details.subject }}</div>
                <div data-log-detail-sha class="mt-1.5 font-mono text-[11px] text-accent-ink" :title="log.details.sha">
                  {{ log.details.sha.slice(0, 8) }}
                </div>
                <pre
                  v-if="log.details.body"
                  class="mt-1 whitespace-pre-wrap font-sans text-muted-foreground"
                  >{{ log.details.body }}</pre>
                <dl
                  class="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[11px] text-muted-foreground"
                >
                  <dt>{{ t("log.author") }}</dt>
                  <dd>{{ log.details.author }} &lt;{{ log.details.authorEmail }}&gt;</dd>
                  <dt>{{ t("log.date") }}</dt>
                  <dd>{{ formatTime(log.details.authorTime) }}</dd>
                  <dt>{{ t("log.parents") }}</dt>
                  <dd class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-mono">
                    <button
                      v-for="(parent, index) in parentLinks"
                      :key="`${index}:${parent.sha}`"
                      type="button"
                      :data-log-parent="parent.sha"
                      :title="parent.sha"
                      :aria-label="t('log.goToParent', { sha: parent.sha })"
                      :aria-busy="pendingParent === parent.sha"
                      :aria-disabled="pendingParent === parent.sha"
                      class="inline-flex items-center gap-1 rounded text-accent-ink underline decoration-primary/40 underline-offset-2 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-disabled:cursor-progress"
                      @click="parent.run"
                      @keydown="onParentKeydown($event, parent.run)"
                      @keyup.space.stop.prevent
                    >
                      <LoaderCircle
                        v-if="pendingParent === parent.sha"
                        class="h-3 w-3 animate-spin motion-reduce:animate-none"
                        aria-hidden="true"
                      />
                      {{ parent.sha.slice(0, 7) }}
                    </button>
                    <span v-if="!parentLinks.length">—</span>
                  </dd>
                  <template v-if="detailReferences.length">
                    <dt>{{ t("log.references") }}</dt>
                    <dd data-log-detail-refs class="min-w-0 break-all whitespace-pre-line">
                      {{ detailReferences.join("\n") }}
                    </dd>
                  </template>
                </dl>
              </div>
              <div v-else-if="!log.selectedSha" class="p-2 text-xs text-muted-foreground">
                {{ t("log.selectCommitHint") }}
              </div>
            </Pane>
          </Splitpanes>
        </Pane>
      </Splitpanes>
    </template>

    <ContextMenuSurface
      v-for="menu in target ? [target] : []"
      :key="menu.id"
      :open="ctx.open"
      :anchor-x="ctx.x"
      :anchor-y="ctx.y"
      :width="260"
      :estimated-height="420"
      :resolve-return-focus="() => commitMenuFocusTarget(menu)"
      @close="closeCtx"
    >
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'any')"
        @click="runMenu(menu, ctxCopy, 'any')"
      >
        {{ t("log.copyRevision") }}
      </button>
      <GraphConnectionsMenu
        v-if="graphMenuActions.length > 1"
        :actions="graphMenuActions"
        :disabled="!canRun(menu, 'any')"
        @select="runMenu(menu, $event.run, 'any')"
      />
      <button
        v-for="action in graphMenuActions.length === 1 ? graphMenuActions : []"
        :key="`${action.jump.direction}:${action.jump.lane}`"
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'any')"
        :title="action.title"
        @click="runMenu(menu, action.run, 'any')"
      >
        <span class="block truncate">{{ action.label }}</span>
        <span v-if="action.subject" class="block truncate text-xs text-muted-foreground">{{ action.subject }}</span>
      </button>
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'write')"
        @click="runMenu(menu, ctxCherryPick, 'write')"
      >
        {{ t("actions.cherryPick") }}
      </button>
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'singleWrite')"
        @click="runMenu(menu, ctxReword, 'singleWrite')"
      >
        {{ t("actions.reword") }}
      </button>
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'singleWrite')"
        @click="runMenu(menu, ctxInteractive, 'singleWrite')"
      >
        {{ t("actions.interactiveRebase") }}
      </button>
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'squash')"
        @click="runMenu(menu, ctxSquash, 'squash')"
      >
        {{ t("actions.squash") }}
      </button>
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'write')"
        @click="runMenu(menu, ctxDrop, 'write')"
      >
        {{ t("actions.dropCommits") }}
      </button>
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'uncommit')"
        @click="runMenu(menu, ctxUncommit, 'uncommit')"
      >
        {{ t("actions.uncommit") }}
      </button>
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'write')"
        @click="runMenu(menu, ctxRevert, 'write')"
      >
        {{ t("actions.revert") }}
      </button>
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'singleWrite')"
        @click="runMenu(menu, ctxReset, 'singleWrite')"
      >
        {{ t("actions.reset") }}
      </button>
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'extract')"
        @click="runMenu(menu, ctxExtract, 'extract')"
      >
        {{ t("actions.extractSelected") }}
      </button>
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'single')"
        @click="runMenu(menu, ctxCompareLocal, 'single')"
      >
        {{ t("history.compareWithLocal") }}
      </button>
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'pair')"
        @click="runMenu(menu, ctxCompareVersions, 'pair')"
      >
        {{ t("history.compareVersions") }}
      </button>
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'single')"
        @click="runMenu(menu, ctxCombined, 'single')"
      >
        {{ t("history.showAllChanges") }}
      </button>
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'single')"
        @click="runMenu(menu, ctxRepoAtRev, 'single')"
      >
        {{ t("history.repoAtRevision") }}
      </button>
    </ContextMenuSurface>
    <ContextMenuSurface
      v-for="menu in fileTarget ? [fileTarget] : []"
      :key="menu.id"
      :open="fileCtx.open"
      :anchor-x="fileCtx.x"
      :anchor-y="fileCtx.y"
      :estimated-height="160"
      @close="closeFileCtx"
    >
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'single')"
        @click="runMenu(menu, fileDiff, 'single')"
      >
        {{ t("actions.showDiff") }}
      </button>
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'single')"
        @click="runMenu(menu, fileHistory, 'single')"
      >
        {{ t("history.showHistory") }}
      </button>
      <button
        role="menuitem"
        type="button"
        class="block w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent"
        :disabled="!canRun(menu, 'extract')"
        @click="runMenu(menu, ctxExtract, 'extract')"
      >
        {{ t("actions.extractSelected") }}
      </button>
    </ContextMenuSurface>
  </div>
</template>

<style scoped>
.repo-history .log-toolbar { flex-wrap: wrap; height: auto; padding-block: 3px; }
.repo-history .log-filter-popup { inset-block-start: 78px; }
.repo-history [data-log-details] { padding: 14px; }
.repo-history [data-commit-sha] > span.tabular-nums { font-size: 12px; }
.repo-history [data-log-refs] > span:first-child {
  color: rgb(var(--foreground)); background: rgb(var(--accent-tone) / .16);
  border: 1px solid rgb(var(--accent-tone) / .32); border-radius: 4px;
  font-weight: 500; font-size: 11px;
}
.repo-history [data-log-refs][title^="HEAD"] > span:first-child {
  background: rgb(var(--primary)); color: rgb(var(--primary-foreground)); font-weight: 600;
}
.repo-history [data-log-refs][title^="tag:"] > span:first-child {
  background: rgb(var(--warning) / .18); border-color: rgb(var(--warning) / .38);
}
.repo-history [data-log-refs][title^="origin/"] > span:first-child {
  background: rgb(var(--success) / .16); border-color: rgb(var(--success) / .4);
}
.repo-history [data-commit-sha][aria-selected=true] {
  background: rgb(var(--accent-tone) / .18); color: rgb(var(--foreground));
  box-shadow: inset 3px 0 rgb(var(--accent-tone));
}
.log-toolbar { display: flex; align-items: center; min-height: 32px; flex: none; gap: 2px; padding-inline: 5px; overflow-x: auto; scrollbar-width: none; background: rgb(var(--background)); font-size: 12px; }
.log-toolbar::-webkit-scrollbar { display: none; }
.log-search { display: flex; align-items: center; min-width: 110px; max-width: 260px; flex: 1 1 175px; gap: 1px; padding-inline: 4px 1px; border: 1px solid rgb(var(--border)); border-radius: 5px; height: 26px; }
.log-search:focus-within { border-color: rgb(var(--accent-ink)); }
.log-search input { min-width: 0; flex: 1; padding-inline: 3px; outline: none; }
.log-icon { display: inline-flex; align-items: center; justify-content: center; flex: none; border-radius: 5px; height: 24px; white-space: nowrap; }
.log-tools { display: flex; gap: 0; margin-inline-start: auto; }
.log-icon { width: 22px; color: rgb(var(--muted-foreground)); }
.log-icon:disabled { opacity: .45; }
.log-icon:hover:not(:disabled) { background: rgb(var(--hover-surface)); color: rgb(var(--foreground)); }
.log-icon[aria-busy="true"], .log-icon[aria-pressed="true"], .log-icon[aria-expanded="true"] { background: var(--menu-active); color: rgb(var(--foreground)); }
.log-filter-popup { position: absolute; inset-block-start: 32px; inset-inline-start: 6px; z-index: 25; width: min(260px, 95%); border: 1px solid var(--menu-edge); border-radius: 10px; padding: 8px; background: var(--menu-paper); box-shadow: 0 6px 20px var(--menu-shadow); }
.log-filter-popup label { display: grid; gap: 4px; }
.log-filter-popup input { border: 1px solid rgb(var(--border)); border-radius: 5px; padding: 4px 6px; }
[data-current-branch][aria-selected="false"]:not(:hover) { background: color-mix(in srgb, rgb(var(--accent-tone)) 8%, rgb(var(--background))); }
</style>
