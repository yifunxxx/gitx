<script setup lang="ts">
import { useFileBlame } from "./fileBlame";
import LineHistoryAction from "./LineHistoryAction.vue";
import FileBlameMenu from "./FileBlameMenu.vue";
import { blameDisplay } from "./blameDisplay";
import { fileTheme } from "@/features/editor/editorThemes";
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { LoaderCircle } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { Compartment, EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import {
  historyKeymap,
  isolateHistory,
  indentWithTab,
  redo,
  redoDepth,
  selectAll,
  undo,
  undoDepth,
} from "@codemirror/commands";
import { fileChangeHighlights } from "./fileChangeHighlights";
import { editorChrome } from "@/features/editor/editorChrome";
import { scrollSearchMatchIntoView } from "@/features/editor/editorSearch";
import {
  detectLanguage,
  lightweightEditorHighlights,
  type EditorLanguage,
} from "@/features/editor/lightweightHighlight";
import { editorEditing, fileDefaultKeymap } from "@/features/editor/editorEditing";
import {
  editorFormatting,
  formatFileDocument,
  cancelFileFormatting,
  type FormattingStatus,
} from "@/features/editor/editorFormatting";
import { editorFolding, foldAllFileCode, unfoldAllFileCode } from "@/features/editor/editorFolding";
import { formatShortcut, shortcutFor } from "@/actions/keymap";
import { getAction } from "@/actions/registry";
import { useFileViewerStore, type FileViewerTab } from "@/stores/fileViewerStore";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import { confirmDialog } from "@/composables/useConfirm";
import { openChangeDiff, openStagingDiff } from "@/features/commit/openChangeDiff";
import { parseSource, restoreEndings, sourceSnapshot, type SourceSnapshot } from "@/components/common/preservedText";
import { changedHunkAnchors, hunkActionGutter, rememberHunkFocus } from "@/features/diff/hunkActions";
import { rollbackHunk } from "@/features/diff/rollbackHunk";
import { beginWorktreeRestore } from "@/stores/worktreeRestoreEditors";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useChangesStore } from "@/stores/changesStore";
import { createFileEditorState, fileViewConfig } from "./fileEditorState";
import { useI18n } from "vue-i18n";
import { formatErrorMessage } from "@/lib/errors";
import { cancellableWait } from "@/lib/cancellableWait";
import { readClipboardText, writeClipboardText } from "@/lib/clipboard";

const props = defineProps<{ tabId: string }>();
const store = useFileViewerStore();
const workspace = useWorkspaceStore();
const changes = useChangesStore();
const { t } = useI18n();

const tab = computed(() => store.tabs.find((t) => t.id === props.tabId));
const host = ref<HTMLDivElement | null>(null);
const stagedCompare = ref<{ x: number; y: number } | null>(null);
watch(() => props.tabId, () => { stagedCompare.value = null; });
function showStagedCompare(event: MouseEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  stagedCompare.value = { x: rect.left, y: rect.bottom + 2 };
}
function compareStaged(otherSide: "staged" | "unstaged" | "three") {
  stagedCompare.value = null;
  if (tab.value?.source !== "index") return;
  if (otherSide === "three") void openStagingDiff(tab.value.path);
  else void openChangeDiff(tab.value.path, otherSide);
}
async function reloadStaged() {
  const target = tab.value;
  if (!target || target.source !== "index" || target.saving || target.loading) return;
  const draft = target.dirty ? target.text : undefined;
  if (draft !== undefined && !await confirmDialog({
    title: t("editor.reloadStaged"),
    message: t("editor.reloadStagedConfirm"),
    confirmLabel: t("editor.reloadStaged"),
    destructive: true,
  })) return;
  if (target === tab.value) await store.reloadStaged(target.id, draft);
}
let view: EditorView | null = null;
let viewTab: FileViewerTab | null = null;
const blame = useFileBlame(tab, () => viewTab === tab.value ? view : null);
let viewGeneration = 0;
let viewEditable = false;
let viewSource: SourceSnapshot | null = null;
const highlights = new Compartment();
const languageHighlights = new Compartment();
let viewLanguage: EditorLanguage | null = null;
const editability = new Compartment();
const rollbackControls = new Compartment();
const rollbackBusy = ref(false);
const rollbackError = ref("");
const rollbackDisabled = computed(() => !tab.value || tab.value.dirty || !tab.value.editable ||
  tab.value.loading || tab.value.saving || tab.value.restorePending || tab.value.fileOperationPending ||
  store.fileMutationPending || rollbackBusy.value || !!tab.value.loadError || !!rollbackError.value);

function rollbackExtensions(state: EditorState) {
  const current = tab.value;
  if (!current || current.source || current.folderPath || !workspace.isRepo || !current.hunks.length) return [];
  return hunkActionGutter(state, changedHunkAnchors(current.hunks), [{
    action: "revert", label: t(current.dirty ? "diff.saveBeforeRollback" : "diff.restoreHeadBlock"),
  }], !!rollbackDisabled.value, (index) => { void runRollback(index); });
}

async function runRollback(index: number) {
  const current = tab.value;
  if (!current || rollbackDisabled.value || !workspace.isRepo || current.folderPath || !current.hunks.some(h => h.index === index) ||
    store.activeId !== current.id || !workspace.repoId || !workspace.repoPath) return;
  const path = current.path, root = workspace.repoPath, repoId = workspace.repoId;
  const navigation = workspace.navigationToken();
  const hunks = current.hunks;
  const belongs = () => tab.value === current && store.tabs.includes(current) && current.path === path &&
    workspace.repoId === repoId && workspace.repoPath === root && workspace.navigationToken() === navigation;
  const canRestore = () => belongs() && store.activeId === current.id && current.hunks === hunks && !current.dirty;
  const restoreFocus = rememberHunkFocus(index, "revert");
  rollbackBusy.value = true;
  let applied = false;
  try {
    if (!(await rollbackHunk({ repoId, path: root, filePath: path, hunkIndexes: [index], revertToHead: true,
      expectedHunks: hunks.map(h => ({ ...h, lines: [...h.lines] })) }, () => { applied = true; },
      canRestore))) return;
    if (workspace.repoId !== repoId || workspace.repoPath !== root || workspace.navigationToken() !== navigation) return;
    if (belongs() && store.activeId === current.id) view?.focus();
    await changes.refresh();
    if (belongs() && changes.error) throw new Error(changes.error);
  } catch (error) {
    if (belongs()) rollbackError.value = `${t(applied ? "diff.hunkRefreshFailed" : "diff.hunkFailed")}: ${formatErrorMessage(error)}`;
  } finally {
    rollbackBusy.value = false;
    if (!applied && restoreFocus) {
      await nextTick();
      if (canRestore() && !rollbackDisabled.value) restoreFocus();
    }
  }
}

async function reviewRollback() {
  const current = tab.value;
  if (!current || current.dirty || rollbackBusy.value || !workspace.repoPath) return;
  const root = workspace.repoPath, navigation = workspace.navigationToken();
  const belongs = () => tab.value === current && workspace.repoPath === root && workspace.navigationToken() === navigation;
  rollbackBusy.value = true;
  let lock: ReturnType<typeof beginWorktreeRestore> | undefined;
  try {
    lock = beginWorktreeRestore(root, [current.path]);
    await store.reloadAfterRollback(current, root, current.path);
    if (!belongs()) return;
    await changes.refresh();
    if (changes.error) throw new Error(changes.error);
    if (belongs()) rollbackError.value = "";
  } catch (error) {
    if (belongs()) rollbackError.value = `${t("diff.loadFailed")}: ${formatErrorMessage(error)}`;
  } finally { lock?.release(); rollbackBusy.value = false; }
}

type MenuAction =
  | "undo"
  | "redo"
  | "cut"
  | "copy"
  | "paste"
  | "selectAll"
  | "save"
  | "foldAll"
  | "formatDocument"
  | "unfoldAll";
type ClipboardAction = "copy" | "cut" | "paste";
type ClipboardRequest = {
  action: ClipboardAction;
  view: EditorView;
  tab: FileViewerTab;
  state: EditorState;
  cancel?: () => void;
};
const clipboardPending = shallowRef<ClipboardRequest | null>(null);
const clipboardFailure = shallowRef<{ request: ClipboardRequest; message: string } | null>(null);
const canRetryClipboard = computed(() => {
  const request = clipboardFailure.value?.request;
  return !!request && clipboardContextCurrent(request);
});
type MenuState = {
  x: number;
  y: number;
  keyboard?: boolean;
  historyTarget?: ReturnType<typeof blame.historyTarget>;
  hasSelection: boolean;
  canUndo: boolean;
  canRedo: boolean;
  editable: boolean;
  dirty: boolean;
  saving: boolean;
};
const menu = ref<MenuState | null>(null);
const formatting = shallowRef<FormattingStatus>({ busy: false });

function dismissFormatting() {
  if (view) cancelFileFormatting(view);
  formatting.value = { busy: false };
  view?.focus();
}

function release() {
  closeMenu();
  formatting.value = { busy: false };
  clipboardPending.value?.cancel?.();
  clipboardPending.value = null;
  clipboardFailure.value = null;
  if (view && viewTab) {
    store.cacheEditorSnapshot(viewTab, {
      state: view.state.update({ effects: fileViewConfig.reconfigure([]) }).state,
      scroll: view.scrollSnapshot(),
      source: viewSource!,
      generation: viewGeneration,
      editable: viewEditable,
      blame: blame.detach(viewTab),
    });
  }
  view?.destroy();
  view = null;
  viewTab = null;
  viewSource = null;
  viewLanguage = null;
}

function closeMenu() {
  menu.value = null;
  blame.closeMenu();
}

function snapshotMenu(event: MouseEvent | KeyboardEvent): MenuState | null {
  if (!view || !tab.value) return null;
  const point =
    "clientX" in event
      ? { x: event.clientX, y: event.clientY }
      : (() => {
          const rect = view.dom.getBoundingClientRect();
          return { x: rect.left + 8, y: rect.top + 8 };
        })();
  return {
    keyboard: event instanceof KeyboardEvent,
    historyTarget: blame.historyTarget(
      event instanceof KeyboardEvent ? undefined : view.posAtCoords(point) ?? undefined,
    ),
    x: point.x,
    y: point.y,
    hasSelection: view.state.selection.ranges.some((range) => !range.empty),
    canUndo: undoDepth(view.state) > 0,
    canRedo: redoDepth(view.state) > 0,
    editable: !!tab.value.editable && !tab.value.restorePending,
    dirty: !!tab.value.dirty,
    saving: !!tab.value.saving,
  };
}

function openMenu(event: MouseEvent | KeyboardEvent) {
  event.preventDefault();
  event.stopPropagation();
  menu.value = snapshotMenu(event);
}

function openKeyboardBlameMenu() {
  const target = menu.value;
  if (!target) return;
  closeMenu();
  blame.openFromKeyboard(target.x, target.y);
}

function menuDisabled(action: MenuAction) {
  const state = menu.value;
  if (!state || !view) return true;
  if (clipboardPending.value && ["copy", "cut", "paste"].includes(action)) return true;
  switch (action) {
    case "undo":
      return !state.editable || !state.canUndo;
    case "redo":
      return !state.editable || !state.canRedo;
    case "cut":
      return !state.editable || !state.hasSelection;
    case "copy":
      return !state.hasSelection;
    case "paste":
      return !state.editable;
    case "formatDocument":
      return !state.editable || formatting.value.busy;
    case "selectAll":
    case "foldAll":
    case "unfoldAll":
      return false;
    case "save":
      return !state.editable || !state.dirty || state.saving;
  }
}

async function runMenu(action: MenuAction) {
  const live = view;
  const current = tab.value;
  closeMenu();
  if (!live || !current) return;
  if (current.restorePending && !["copy", "selectAll", "foldAll", "unfoldAll"].includes(action))
    return;
  live.focus();
  switch (action) {
    case "formatDocument":
      formatFileDocument(live);
      break;
    case "foldAll":
      foldAllFileCode(live);
      break;
    case "unfoldAll":
      unfoldAllFileCode(live);
      break;
    case "undo":
      undo(live);
      break;
    case "redo":
      redo(live);
      break;
    case "selectAll":
      selectAll(live);
      break;
    case "copy":
    case "cut":
    case "paste":
      await runClipboard(action);
      break;
    case "save":
      await store.save(current.id);
      break;
  }
}

async function runClipboard(action: ClipboardAction) {
  const target = view;
  const current = tab.value;
  if (!target || !current || clipboardPending.value) return;
  const state = target.state;
  const selected = state.selection.ranges.filter((range) => !range.empty);
  const request: ClipboardRequest = { action, view: target, tab: current, state };
  if (!clipboardContextCurrent(request) || (action !== "paste" && !selected.length)) return;
  clipboardFailure.value = null;
  clipboardPending.value = request;
  try {
    const wait = cancellableWait<string | void>(
      action === "paste"
        ? readClipboardText()
        : writeClipboardText(
            selected.map(({ from, to }) => state.sliceDoc(from, to)).join(state.lineBreak),
          ),
    );
    request.cancel = wait.cancel;
    const result = await wait.result;
    if (result.cancelled) return;
    if (clipboardPending.value !== request || !clipboardContextCurrent(request)) return;
    if (action === "copy") return;
    if (action === "cut") {
      target.dispatch({
        changes: selected.map(({ from, to }) => ({ from, to })),
        userEvent: "delete.cut",
        scrollIntoView: true,
      });
      return;
    }
    const insert = state.toText(result.value ?? "");
    let lineNumber = 1;
    // Match CodeMirror's keyboard paste: distribute equally many lines,
    // otherwise insert the entire text at every selection/cursor.
    const changes =
      insert.lines === state.selection.ranges.length
        ? state.changeByRange((range) => {
            const line = insert.line(lineNumber++);
            return {
              changes: { from: range.from, to: range.to, insert: line.text },
              range: EditorSelection.cursor(range.from + line.length, -1),
            };
          })
        : state.replaceSelection(insert);
    target.dispatch(changes, { userEvent: "input.paste", scrollIntoView: true });
  } catch (reason) {
    if (clipboardPending.value === request && clipboardContextCurrent(request))
      clipboardFailure.value = { request, message: formatErrorMessage(reason) };
  } finally {
    request.cancel = undefined;
    if (clipboardPending.value === request) clipboardPending.value = null;
  }
}

function retryClipboard() {
  const request = clipboardFailure.value?.request;
  if (request && clipboardContextCurrent(request)) void runMenu(request.action);
}

function dismissClipboardFailure() {
  clipboardFailure.value = null;
  view?.focus();
}

function clipboardContextCurrent({ view: target, tab: current, state, action }: ClipboardRequest) {
  return (
    view === target &&
    tab.value === current &&
    store.tabs.includes(current) &&
    (action === "copy" ||
      (current.editable && !current.restorePending && target.state.facet(EditorView.editable))) &&
    !current.loading &&
    target.state.doc === state.doc &&
    target.state.selection.eq(state.selection)
  );
}

function mount() {
  release();
  if (!host.value || !tab.value || tab.value.loading || tab.value.loadError) return;
  const current = tab.value;
  const snapshot = store.takeEditorSnapshot(current);
  const state = snapshot?.state ?? createFileEditorState(current.text);
  viewTab = current;
  viewGeneration = current.loadGeneration;
  viewEditable = current.editable;
  viewSource = snapshot?.source ?? sourceSnapshot(state);
  store.setEditorDocument(current.id, viewSource, true);
  viewLanguage = detectLanguage(current.path);
  const hunks = current.hunks;
  view = new EditorView({
    parent: host.value,
    scrollTo: snapshot?.scroll,
    state: state.update({
      effects: fileViewConfig.reconfigure([
        // Update fewer offscreen syntax nodes per batch during continuous WebView scrolling.
        EditorView.viewportMargin.of(240),
        rollbackControls.of(rollbackExtensions(state)),
        blame.slot.of([]),
        lineNumbers({ domEventHandlers: blame.gutterEvents }),
        keymap.of([
          {
            key: "Mod-s",
            run: () => {
              if (tab.value === current) void store.save(current.id);
              return true;
            },
            preventDefault: true,
          },
          { key: "Mod-Shift-z", run: redo, preventDefault: true },
          indentWithTab,
          ...fileDefaultKeymap,
          ...historyKeymap,
        ]),
        editability.of([
          EditorView.editable.of(!!current.editable && !current.restorePending),
          EditorState.readOnly.of(!current.editable || !!current.restorePending),
        ]),
        ...editorChrome({ caret: !!current.editable, translate: t }),
        editorEditing(() => current.path),
        editorFolding({ path: () => current.path, translate: t }, snapshot?.state),
        editorFormatting({
          path: () => current.path,
          onStatus: (status) => {
            if (tab.value === current && viewTab === current) formatting.value = status;
          },
        }),
        languageHighlights.of(lightweightEditorHighlights({ filePath: current.path })),
        fileTheme,
        highlights.of(fileChangeHighlights(hunks)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged || update.selectionSet) clipboardFailure.value = null;
          if (!update.docChanged) return;
          if (tab.value !== current || !store.tabs.includes(current)) return;
          viewSource = sourceSnapshot(update.state);
          store.setEditorDocument(current.id, viewSource);
        }),
        EditorView.domEventHandlers({
          mousedown: (event, editorView) => {
            if (event.button !== 2) return false;
            if (!(event.target instanceof Node) || !editorView.contentDOM.contains(event.target))
              return false;
            const position = editorView.posAtCoords({ x: event.clientX, y: event.clientY });
            if (
              position == null ||
              !editorView.state.selection.ranges.some(
                (range) => !range.empty && position >= range.from && position <= range.to,
              )
            )
              return false;
            // WebView can collapse an unfocused selection before contextmenu.
            // A right click inside selected text should keep every range.
            event.preventDefault();
            editorView.focus();
            return true;
          },
          contextmenu: (event) => {
            openMenu(event);
            return true;
          },
        }),
      ]),
    }).state,
  });
  blame.restore(snapshot?.blame);
}

let loadRetryFocus: { tab: FileViewerTab; button: HTMLElement } | null = null;

watch(() => tab.value?.diskRevision, () => {
  if (!view || viewTab !== tab.value || !tab.value) return;
  const source = parseSource(tab.value.text);
  const length = source.doc.length;
  const selection = EditorSelection.create(view.state.selection.ranges.map(range =>
    EditorSelection.range(Math.min(range.anchor, length), Math.min(range.head, length))), view.state.selection.mainIndex);
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: source.doc }, selection,
    effects: restoreEndings.of(source.endings), annotations: isolateHistory.of("full"), userEvent: "input.rollback" });
  viewSource = sourceSnapshot(view.state);
  store.setEditorDocument(tab.value.id, viewSource, true);
}, { flush: "sync" });

watch([() => tab.value?.hunks, rollbackDisabled, () => tab.value?.dirty, () => t("diff.restoreHeadBlock")], () => {
  if (view && viewTab === tab.value) view.dispatch({ effects: rollbackControls.reconfigure(rollbackExtensions(view.state)) });
}, { flush: "post" });
watch(() => tab.value, () => { rollbackError.value = ""; });

function retryStillOwnsFocus(button: HTMLElement) {
  return (
    document.activeElement === button ||
    (!button.isConnected && document.activeElement === document.body)
  );
}

function revealPosition() {
  const target = tab.value?.reveal;
  if (!view || viewTab !== tab.value || !target || tab.value?.loading) return;
  // A search jump is a request, not the tab's permanent cursor position.
  tab.value.reveal = undefined;
  const line = view.state.doc.line(
    Math.max(1, Math.min(view.state.doc.lines, Math.floor(target.line))),
  );
  const position =
    line.from +
    Math.max(0, Math.min(line.length, Math.floor(target.column) - 1));
  view.dispatch({
    selection: { anchor: position },
    effects: scrollSearchMatchIntoView(EditorSelection.cursor(position), view),
  });
  if (
    loadRetryFocus?.tab !== tab.value ||
    retryStillOwnsFocus(loadRetryFocus.button)
  ) {
    view.focus();
  }
}
watch(() => tab.value?.reveal, revealPosition, { flush: "post" });

async function retryFileLoad(event: MouseEvent) {
  const current = tab.value;
  const button = event.currentTarget;
  if (!current || current.loading || !(button instanceof HTMLElement)) return;
  const request = { tab: current, button };
  loadRetryFocus = request;
  try {
    await store.retryLoad(current.id);
    await nextTick();
    if (
      tab.value === current &&
      !current.loading &&
      !current.loadError &&
      retryStillOwnsFocus(button)
    )
      view?.focus();
  } finally {
    if (loadRetryFocus === request) loadRetryFocus = null;
  }
}

watch(
  () => tab.value?.restorePending,
  () => {
    if (!view || !tab.value || viewTab !== tab.value) return;
    closeMenu();
    const editable = !!tab.value.editable && !tab.value.restorePending;
    // Temporary disk-write protection must not remount the editor: failed
    // restores retain selection, scroll position and the complete undo history.
    view.dispatch({
      effects: editability.reconfigure([
        EditorView.editable.of(editable),
        EditorState.readOnly.of(!editable),
      ]),
    });
  },
  { flush: "sync" },
);

// A loading tab replaces the host during render. Capture geometry before Vue
// detaches the old editor; the post-render watcher mounts its replacement.
watch(
  [
    () => tab.value,
    () => tab.value?.loading,
    () => tab.value?.editable,
    () => tab.value?.loadGeneration,
  ],
  release,
  { flush: "pre" },
);

onBeforeUnmount(() => {
  closeMenu();
  release();
});
watch(
  [
    host,
    () => tab.value,
    () => tab.value?.loading,
    () => tab.value?.editable,
    () => tab.value?.loadGeneration,
  ],
  () => {
    mount();
    revealPosition();
  },
  // Loading replaces the host with v-if; wait until Vue has mounted its replacement.
  { flush: "post" },
);
watch(
  () => tab.value?.hunks,
  (hunks) => {
    if (!view || viewTab !== tab.value || !tab.value || !hunks || tab.value.dirty) return;
    // Updating saved line marks must preserve the draft, selection and undo history.
    view.dispatch({ effects: highlights.reconfigure(fileChangeHighlights(hunks)) });
  },
  { flush: "post" },
);
watch(
  () => tab.value?.path,
  () => {
    if (!view || !tab.value || viewTab !== tab.value || tab.value.loading) return;
    const language = detectLanguage(tab.value.path);
    if (viewLanguage === language) {
      view.dispatch({});
      return;
    }
    viewLanguage = language;
    // A renamed file keeps its draft, selection, history and editor instance.
    // Only its language-dependent presentation needs to be replaced.
    view.dispatch({
      effects: languageHighlights.reconfigure(
        lightweightEditorHighlights({ filePath: tab.value.path }),
      ),
    });
  },
  { flush: "post" },
);

const menuActions = computed(() => {
  const selected = menu.value?.hasSelection;
  const actions: MenuAction[] = selected
    ? ["cut", "copy", "paste", "undo", "redo", "selectAll", "save"]
    : ["undo", "redo", "paste", "selectAll", "save"];
  return [...actions, "formatDocument", "foldAll", "unfoldAll"] as MenuAction[];
});

function menuShortcut(action: MenuAction) {
  const id =
    action === "formatDocument"
      ? "Editor.FormatDocument"
      : action === "foldAll"
        ? "Editor.FoldAll"
        : action === "unfoldAll"
          ? "Editor.UnfoldAll"
          : null;
  const definition = id ? getAction(id) : undefined;
  const chord = definition && shortcutFor(definition)[0];
  return chord ? formatShortcut(chord) : "";
}
</script>

<template>
  <div
    v-if="tab"
    class="flex h-full min-h-0 flex-col"
    :aria-busy="tab.loading || tab.restorePending || !!clipboardPending || formatting.busy || blame.busy.value || undefined"
    @keydown="
      ($event.key === 'ContextMenu' || ($event.shiftKey && $event.key === 'F10')) &&
      openMenu($event)
    "
  >
    <div class="flex h-8 items-center gap-2 border-b bg-dbx-chrome px-2 text-xs">
      <template v-if="tab.source === 'index'">
        <span class="min-w-0 truncate text-muted-foreground" :title="tab.path">
          {{ t("editor.stagedBanner", { file: tab.path.split('/').at(-1) }) }}
        </span>
        <Button variant="ghost" size="xs" class="shrink-0" @click="store.open(tab.path)">
          {{ t("editor.showLocalVersion") }}
        </Button>
        <Button variant="ghost" size="xs" class="shrink-0" aria-haspopup="menu"
          :aria-expanded="!!stagedCompare" :disabled="tab.loading || !!tab.loadError"
          @click="showStagedCompare">
          {{ t("editor.compareStaged") }}
        </Button>
        <ContextMenuSurface v-if="stagedCompare" :open="true" :anchor-x="stagedCompare.x"
          :anchor-y="stagedCompare.y" :width="176" :label="t('editor.compareStaged')"
          prefer-below @close="stagedCompare = null">
          <button role="menuitem" type="button" class="w-full px-2 py-1.5 text-left text-xs" @click="compareStaged('staged')">
            {{ t("editor.compareStagedHead") }}
          </button>
          <button role="menuitem" type="button" class="w-full px-2 py-1.5 text-left text-xs" @click="compareStaged('unstaged')">
            {{ t("editor.compareStagedLocal") }}
          </button>
          <button role="menuitem" type="button" class="w-full px-2 py-1.5 text-left text-xs" @click="compareStaged('three')">
            {{ t("diff.compareThree") }}
          </button>
        </ContextMenuSurface>
      </template>
      <template v-else>
        <span class="min-w-0 truncate font-medium" :title="tab.path">{{ tab.path }}</span>
        <span v-if="blame.busy.value" role="status" data-blame-busy
          class="flex shrink-0 items-center gap-1.5 text-muted-foreground">
          <LoaderCircle class="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          {{ t("blame.loading") }}
        </span>
        <span v-if="!tab.folderPath" class="text-muted-foreground">vs HEAD</span>
      </template>
      <span v-if="tab.dirty" class="text-muted-foreground">· {{ t("editor.unsaved") }}</span>
      <span v-if="tab.saving" class="text-muted-foreground">· {{ t("editor.saving") }}</span>
      <span v-if="tab.restorePending" role="status" class="text-muted-foreground"
        >· {{ t("history.restoring") }}</span
      >
      <span v-if="tab.deletedOnDisk" class="text-warning">{{ t("fileOps.deletedDraft") }}</span>
    </div>
    <div
      v-if="blame.error.value"
      role="alert"
      class="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-2 py-1 text-xs"
    >
      <span class="max-h-24 min-w-[min(100%,14rem)] flex-1 overflow-y-auto text-destructive [overflow-wrap:anywhere]">
        {{ blame.error.value }}
      </span>
      <div class="ml-auto flex flex-wrap items-center gap-1">
        <Button size="xs" variant="outline" @click="blame.load">{{ t("blame.refresh") }}</Button>
        <Button size="xs" variant="ghost" @click="blame.toggle">{{ t("blame.hide") }}</Button>
      </div>
    </div>
    <div v-if="tab.stagedSaveError" role="alert" class="flex shrink-0 items-start gap-2 border-b px-2 py-1 text-xs">
      <span class="min-w-0 flex-1 break-words text-destructive">{{ tab.stagedSaveError }}</span>
      <Button size="xs" variant="outline" :disabled="tab.saving || tab.loading" @click="reloadStaged">
        {{ t("editor.reloadStaged") }}
      </Button>
    </div>
    <div v-if="rollbackError" role="alert" class="flex shrink-0 items-start gap-2 border-b px-2 py-1 text-xs">
      <span class="min-w-0 flex-1 break-words text-destructive">{{ rollbackError }}</span>
      <Button size="xs" variant="outline" :disabled="rollbackBusy || tab.dirty" @click="reviewRollback">
        {{ t("diff.refreshHunks") }}
      </Button>
    </div>
    <div
      v-if="clipboardPending"
      role="status"
      class="shrink-0 border-b px-2 py-1 text-xs text-muted-foreground"
    >
      {{ t(`editor.clipboardPending.${clipboardPending.action}`) }}
    </div>
    <div
      v-if="clipboardFailure"
      role="alert"
      class="flex shrink-0 items-start gap-2 border-b px-2 py-1 text-xs"
    >
      <span class="max-h-24 min-w-0 flex-1 overflow-auto break-words text-destructive">
        {{ t(`editor.clipboardFailed.${clipboardFailure.request.action}`) }}
        {{ clipboardFailure.message }}
      </span>
      <button
        type="button"
        data-clipboard-retry
        class="shrink-0 rounded px-1 hover:bg-accent focus-visible:outline-2 disabled:opacity-40"
        :disabled="!canRetryClipboard"
        @click="retryClipboard"
      >
        {{ t("editor.retryClipboard") }}
      </button>
      <button
        type="button"
        class="shrink-0 rounded px-1 hover:bg-accent focus-visible:outline-2"
        @click="dismissClipboardFailure"
      >
        {{ t("editor.dismissClipboard") }}
      </button>
    </div>
    <div
      v-if="formatting.busy || formatting.error || formatting.unsupported"
      data-format-status
      :role="formatting.error ? 'alert' : 'status'"
      class="flex shrink-0 items-start gap-2 border-b px-2 py-1 text-xs"
    >
      <span
        class="max-h-24 min-w-0 flex-1 overflow-auto break-words"
        :class="formatting.error ? 'text-destructive' : 'text-muted-foreground'"
      >
        {{
          formatting.busy
            ? t("editor.formatting")
            : formatting.unsupported
              ? t("editor.formatUnsupported")
              : t("editor.formatFailed")
        }}
        <template v-if="formatting.error">{{ formatting.error }}</template>
      </span>
      <button
        type="button"
        data-format-dismiss
        class="shrink-0 rounded px-1 hover:bg-accent focus-visible:outline-2"
        @click="dismissFormatting"
      >
        {{ formatting.busy ? t("editor.cancelFormat") : t("editor.dismissClipboard") }}
      </button>
    </div>
    <div
      v-if="tab.loadError"
      role="alert"
      class="space-y-2 border-b p-3 text-xs"
    >
      <div
        class="max-h-40 overflow-auto whitespace-pre-wrap break-words text-destructive"
      >
        {{ t("editor.loadFailed") }}: {{ tab.loadError }}
      </div>
      <Button
        size="xs"
        variant="outline"
        :disabled="
          tab.loading ||
          tab.saving ||
          tab.dirty ||
          store.fileMutationPending ||
          tab.fileOperationPending ||
          tab.restorePending
        "
        @click="retryFileLoad"
      >
        {{ t("editor.retryLoad") }}
      </Button>
    </div>
    <div
      v-if="tab.loading"
      role="status"
      class="flex items-center gap-2 p-4 text-xs text-muted-foreground"
    >
      <LoaderCircle
        class="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
        aria-hidden="true"
      />
      {{ t("editor.loading") }}
    </div>
    <div
      v-else-if="!tab.loadError"
      ref="host"
      class="min-h-0 flex-1 overflow-hidden"
      data-file-viewer-host
      :data-blame-available="blame.available.value || undefined"
      :data-blame-columns="blame.active.value ? blameDisplay.columns.join(' ') : undefined"
      :data-blame-color="blame.active.value ? blameDisplay.color : undefined"
      :data-blame-refreshing="blame.busy.value || undefined"
      @contextmenu="openMenu"
    />
    <FileBlameMenu :blame="blame" />
    <ContextMenuSurface
      :label="t('editor.menu')"
      :open="!!menu"
      :anchor-x="menu?.x ?? 0"
      :anchor-y="menu?.y ?? 0"
      :width="280"
      :estimated-height="(menuActions.length + (menu?.keyboard && blame.available.value ? 1 : 0) + Number(!!menu?.historyTarget)) * 32"
      @close="closeMenu"
    >
      <div>
        <button
          v-for="action in menuActions"
          :key="action"
          type="button"
          role="menuitem"
          class="flex w-full items-center justify-between gap-4 rounded px-2 py-1.5 text-left text-xs hover:bg-accent focus:bg-accent focus:outline-none disabled:opacity-40"
          :data-editor-action="action"
          :disabled="menuDisabled(action)"
          @click="runMenu(action)"
        >
          <span>{{ t(`editor.${action}`) }}</span>
          <span v-if="menuShortcut(action)" class="text-muted-foreground">{{
            menuShortcut(action)
          }}</span>
        </button>
        <LineHistoryAction v-if="menu?.historyTarget" :target="menu.historyTarget" @close="closeMenu" />
        <button
          v-if="menu?.keyboard && blame.available.value"
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          data-blame-action="options"
          class="flex w-full rounded px-2 py-1.5 text-left text-xs hover:bg-accent focus:bg-accent focus:outline-none"
          @click="openKeyboardBlameMenu"
        >
          {{ t("blame.menu") }}…
        </button>
      </div>
    </ContextMenuSurface>
  </div>
</template>

<style>
.cm-file-modified {
  border-left: 2px solid #ca8a04;
}
.cm-diff-insert {
  border-left: 2px solid #16a34a;
}
</style>
