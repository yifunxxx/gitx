import { computed, ref, shallowRef, watch, type ComputedRef } from "vue";
import { useI18n } from "vue-i18n";
import { Compartment } from "@codemirror/state";
import { gutter, type BlockInfo, type EditorView } from "@codemirror/view";
import { getBackend, type BlameLine } from "@/lib/backend";
import { cancellableWait } from "@/lib/cancellableWait";
import { markContextHandled } from "@/lib/contextMenu";
import { writeClipboardText } from "@/lib/clipboard";
import { toast } from "@/composables/useToast";
import { formatErrorMessage } from "@/lib/errors";
import type { FileEditorSnapshot } from "./fileEditorState";
import type { FileViewerTab } from "@/stores/fileViewerStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useBranchesStore } from "@/stores/branchesStore";
import { useChangesStore } from "@/stores/changesStore";
import { useLayoutStore } from "@/stores/layoutStore";
import { useHistoryStore } from "@/stores/historyStore";
import { useLogStore } from "@/stores/logStore";
import {
  annotationRow,
  blameAt,
  blameMarkers,
  coversDocument,
  highlightCommit,
} from "./blameAnnotations";
import "./blameAnnotations.css";

export function useFileBlame(
  tab: ComputedRef<FileViewerTab | undefined>,
  editor: () => EditorView | null,
) {
  const workspace = useWorkspaceStore();
  const changes = useChangesStore();
  const branches = useBranchesStore();
  const head = computed(() => {
    const refs = branches.refs;
    // Detached checkouts have no local branch marked isHead.
    const revision = refs?.detached ? refs.current : refs?.local.find((ref) => ref.isHead)?.sha;
    return JSON.stringify([workspace.branch?.head, refs?.detached, revision]);
  });
  type Cache = NonNullable<FileEditorSnapshot["blame"]>["cache"];
  const { t } = useI18n();
  const slot = new Compartment();
  const active = ref(false);
  const ignore = ref(false);
  const busy = ref(false);
  const error = ref("");
  const menu = shallowRef<{
    x: number;
    y: number;
    line?: BlameLine;
    row?: number;
    target?: ReturnType<typeof historyTarget>;
  } | null>(null);
  let displayed: {
    cache: NonNullable<Cache>;
    current: () => boolean;
    marker: ReturnType<typeof blameMarkers>;
  } | null = null;
  let generation = 0;
  let pending: { cancel: () => void; jobId?: string } | null = null;
  let resumeTimer: ReturnType<typeof setTimeout> | undefined;
  const available = computed(
    () =>
      !!(
        workspace.isRepo &&
        workspace.repoId &&
        workspace.repoPath &&
        tab.value?.editable &&
        !tab.value.source &&
        !tab.value.folderPath &&
        !tab.value.loading &&
        !tab.value.loadError &&
        !tab.value.deletedOnDisk
      ),
  );
  const historyBlocked = computed(() => {
    const file = tab.value;
    if (file?.saving) return t("editor.saving");
    if (file?.restorePending || file?.fileOperationPending) return t("blame.wait");
    if (!file || !available.value) return "";

    // Git may still find history for staged additions and renames. Only block a known
    // unversioned entry from this repository, without starting a status read on right-click.
    const status = changes.snapshot;
    if (!status || status.repoId !== workspace.repoId || changes.error) return "";
    const path = file.path;
    const entry = status.files.find(
      (item) => item.path === path || (item.path.endsWith("/") && path.startsWith(item.path)),
    );
    if (entry?.kind === "ignored") return t("blame.ignored");
    return entry?.kind === "untracked" ? t("blame.untracked") : "";
  });

  const blockedReason = computed(() => {
    if (historyBlocked.value) return historyBlocked.value;
    if (tab.value?.dirty) return t("blame.save");
    if (available.value && !tab.value?.baseline) return t("blame.empty");
    return "";
  });

  function historyTarget(position?: number, gutter = false) {
    const view = editor();
    const file = tab.value;
    if (!view || !file || !available.value || historyBlocked.value) return;
    const { doc, selection } = view.state;
    const clicked = doc.lineAt(position ?? selection.main.head);
    const selected =
      position == null
        ? selection.main
        : selection.ranges.find(
            (range) =>
              !range.empty &&
              (gutter
                ? range.from <= clicked.to && range.to > clicked.from
                : range.from <= position && position < range.to),
          );
    const range =
      selected && !selected.empty
        ? { start: doc.lineAt(selected.from).number, end: doc.lineAt(selected.to - 1).number }
        : { start: clicked.number, end: clicked.number };
    // CodeMirror has an extra empty row after a terminal newline. Git does not.
    if (range.start === doc.lines && !doc.line(doc.lines).length) return;
    const path = file.path;
    const token = workspace.navigationToken();
    return {
      ...range,
      run() {
        closeMenu();
        if (
          editor() !== view ||
          view.state.doc !== doc ||
          tab.value !== file ||
          file.path !== path ||
          !available.value ||
          historyBlocked.value ||
          workspace.navigationToken() !== token
        )
          return;
        void useHistoryStore().openLineHistory(path, range, doc.toString());
      },
    };
  }

  function closeMenu() {
    menu.value = null;
  }
  function openMenu(x: number, y: number, number?: number, position?: number) {
    if (!available.value || !editor()) return;
    const line =
      number && displayed && (busy.value || displayed.current())
        ? blameAt(displayed.cache.lines, number)
        : undefined;
    menu.value = { x, y, line, row: number, target: historyTarget(position, true) };
  }
  const gutterEvents = {
    mousedown(_view: EditorView, _block: BlockInfo, event: Event) {
      // Leave the selection, including multiple ranges, exactly where it was.
      return available.value && event instanceof MouseEvent && event.button === 2;
    },
    contextmenu(view: EditorView, block: BlockInfo, event: Event) {
      if (!available.value || view !== editor() || !(event instanceof MouseEvent)) return false;
      markContextHandled(event);
      const row = annotationRow(event);
      const number = Number(row?.dataset.blameLine);
      const position =
        number && number <= view.state.doc.lines ? view.state.doc.line(number).from : block.from;
      openMenu(event.clientX, event.clientY, number, position);
      return true;
    },
  };
  function openFromKeyboard(x: number, y: number) {
    const state = editor()?.state;
    if (state) openMenu(x, y, state.doc.lineAt(state.selection.main.head).number);
  }
  function jump(sha: string) {
    if (!displayed?.current()) return;
    const layout = useLayoutStore();
    layout.showTool("git");
    layout.activeBottomTab = "log";
    useLogStore().annotationTarget = { sha };
  }
  async function runLineAction(action: "copy" | "log") {
    const { line, row } = menu.value ?? {};
    closeMenu();
    if (
      !line ||
      !row ||
      line.notCommitted ||
      !displayed?.current() ||
      blameAt(displayed.cache.lines, row) !== line
    )
      return;
    if (action === "log") return jump(line.sha);
    try {
      await writeClipboardText(line.sha);
      toast({ title: t("log.copiedRevision") });
    } catch (reason) {
      toast({ title: t("editor.clipboardFailed.copy"), description: formatErrorMessage(reason) });
    }
  }
  // A syntax parse can keep an old gutter configuration alive. Look up the
  // current data at use time so replacing or hiding it releases the whole array.
  function annotationGutter() {
    return gutter({
      class: "cm-blame",
      domEventHandlers: {
        ...gutterEvents,
        click(view, _block, event) {
          const row = annotationRow(event);
          if (!row || view !== editor() || !displayed?.current()) return false;
          const line = blameAt(displayed.cache.lines, Number(row.dataset.blameLine));
          if (line && !line.notCommitted && line.sha === row.dataset.blameCommit) jump(line.sha);
          return true;
        },
        mouseover(_view, _block, event) {
          highlightCommit(event, annotationRow(event)?.dataset.blameCommit);
          return false;
        },
        mouseleave(_view, _block, event) {
          highlightCommit(event);
          return false;
        },
      },
      lineMarker: (view, block) => displayed?.marker(view, block) ?? null,
    });
  }
  function removeGutter() {
    if (displayed) {
      displayed = null;
      editor()?.dispatch({ effects: slot.reconfigure([]) });
    }
  }
  function cancelLoad() {
    clearTimeout(resumeTimer);
    resumeTimer = undefined;
    generation++;
    // Release the editor immediately, even if the native reply is delayed.
    const request = pending;
    pending = null;
    request?.cancel();
    if (request?.jobId) {
      void getBackend()
        .jobCancel(request.jobId)
        .catch(() => {
          // A finished job may disappear before cancellation reaches the backend.
        });
    }
    busy.value = false;
  }
  function close() {
    active.value = false;
    closeMenu();
    cancelLoad();
    error.value = "";
    removeGutter();
  }
  // Release runs before the editor is destroyed, for both a component
  // unmount and a file-to-file switch that reuses the same component.
  function detach(file: FileViewerTab): FileEditorSnapshot["blame"] {
    const saved =
      active.value && !error.value && !file.dirty
        ? {
            path: file.path,
            navigation: workspace.navigationToken(),
            diskRevision: file.diskRevision,
            ignoreWhitespace: ignore.value,
            cache: busy.value ? undefined : displayed?.cache,
          }
        : undefined;
    displayed = null;
    close();
    ignore.value = false;
    return saved;
  }
  function restore(saved: FileEditorSnapshot["blame"]) {
    const file = tab.value;
    if (
      !file ||
      !saved ||
      saved.path !== file.path ||
      saved.navigation !== workspace.navigationToken() ||
      saved.diskRevision !== file.diskRevision ||
      !available.value ||
      blockedReason.value ||
      !editor()
    )
      return;
    ignore.value = saved.ignoreWhitespace;
    active.value = true;
    const cache = saved.cache;
    if (
      cache &&
      cache.repoId === workspace.repoId &&
      cache.root === workspace.repoPath &&
      cache.head === head.value &&
      cache.baseline === file.baseline
    ) {
      void loadAnnotations(cache);
      return;
    }
    scheduleLoad();
  }
  function scheduleLoad() {
    busy.value = true;
    // Coalesce quick tab switches and successive status/refs publications.
    resumeTimer = setTimeout(() => {
      resumeTimer = undefined;
      busy.value = false;
      void load();
    }, 120);
  }
  function load() {
    return loadAnnotations();
  }
  async function loadAnnotations(cache?: Cache) {
    closeMenu();
    if (busy.value) return;
    const file = tab.value;
    const view = editor();
    const { repoPath: path, repoId } = workspace;
    if (
      !active.value ||
      !available.value ||
      !view ||
      !file ||
      blockedReason.value ||
      !path ||
      !repoId
    )
      return;
    // Invalidate actions immediately, but leave the column in place until its replacement is ready.
    const token = ++generation;
    const revision = head.value;
    error.value = "";
    const filePath = file.path;
    const doc = view.state.doc;
    const current = () =>
      token === generation &&
      revision === head.value &&
      editor() === view &&
      view.state.doc === doc &&
      file.path === filePath &&
      !blockedReason.value &&
      available.value &&
      workspace.repoPath === path &&
      workspace.repoId === repoId;
    const display = (data: NonNullable<Cache>) => {
      displayed = { cache: data, current, marker: blameMarkers(data.lines, t("blame.local")) };
      view.dispatch({ effects: slot.reconfigure(annotationGutter()) });
    };
    if (cache) {
      display(cache);
      return;
    }
    busy.value = true;
    try {
      const backend = getBackend();
      const jobId = crypto.randomUUID();
      const blame = cancellableWait(
        backend.blameFile({
          path,
          repoId,
          jobId,
          filePath,
          rev: "WORKTREE",
          ignoreWhitespace: ignore.value,
          grouped: true,
        }),
      );
      pending = { jobId, cancel: blame.cancel };
      const result = await blame.result;
      if (result.cancelled || !current()) return;
      const { lines } = result.value;
      // Git has finished. The disk check can be abandoned independently.
      const check = cancellableWait(backend.fsReadFile({ folderPath: path, filePath }));
      pending = { cancel: check.cancel };
      const disk = await check.result;
      if (disk.cancelled || !current()) return;
      if (
        disk.value !== file.baseline ||
        !coversDocument(lines, doc.lines - Number(!doc.line(doc.lines).length))
      )
        throw new Error(t("blame.changed"));
      if (!lines.length) throw new Error(t("blame.empty"));
      display({ repoId, root: path, head: revision, baseline: disk.value, lines });
      // Refresh the revision only. The caret or selection may no longer
      // describe the line range the user right-clicked.
      const target = menu.value;
      if (target?.line && target.row) menu.value = { ...target, line: blameAt(lines, target.row) };
    } catch (reason) {
      if (current()) {
        if (
          typeof reason === "object" &&
          reason &&
          "code" in reason &&
          reason.code === "cancelled"
        ) {
          // The user cancelled from Background Processes. Don't cancel twice
          // or open an error banner that shifts the editor under the pointer.
          pending = null;
          close();
          toast({ title: t("blame.cancelled"), history: false });
          return;
        }
        closeMenu();
        removeGutter();
        const message = formatErrorMessage(reason);
        // Status can be absent or exclude ignored files. GitRunner uses LC_ALL=C.
        if (message === "fatal: no such ref: HEAD") error.value = t("blame.noHead");
        else if (message.startsWith("fatal: no such path ") && message.endsWith(" in HEAD"))
          error.value = t("blame.noHistory");
        else if (message === "Blame output too large") error.value = t("blame.tooLarge");
        else error.value = message;
      }
    } finally {
      if (token === generation) {
        pending = null;
        busy.value = false;
      }
    }
  }
  watch(
    [
      tab,
      available,
      () => tab.value?.path,
      () => tab.value?.dirty,
      () => tab.value?.loadGeneration,
      () => tab.value?.diskRevision,
      () => tab.value?.restorePending,
      () => tab.value?.fileOperationPending,
      () => tab.value?.saving,
      () => workspace.repoId,
      () => workspace.repoPath,
      () => workspace.navigationToken(),
    ],
    ([file], [previous]) => {
      closeMenu();
      // On a tab switch detach() still needs the outgoing file's settings.
      if (active.value && file === previous) close();
    },
  );
  watch(
    () => active.value && !!blockedReason.value,
    (blocked) => {
      if (blocked && editor()) close();
    },
  );
  watch(
    () => active.value && head.value,
    (next, previous) => {
      if (!previous || !next || !editor() || blockedReason.value) return;
      // Amend, commit or checkout can change attribution without changing a
      // single byte on disk. Keep the column width while replacing its data.
      closeMenu();
      cancelLoad();
      error.value = "";
      scheduleLoad();
    },
    { flush: "sync" },
  );
  function toggle() {
    closeMenu();
    if (active.value) return close();
    if (!available.value || blockedReason.value || !editor()) return;
    active.value = true;
    void load();
  }
  function toggleIgnore() {
    closeMenu();
    if (active.value && !busy.value) {
      ignore.value = !ignore.value;
      void load();
    }
  }
  return {
    available,
    blockedReason,
    detach,
    restore,
    slot,
    active,
    ignore,
    busy,
    error,
    toggle,
    load,
    menu,
    closeMenu,
    gutterEvents,
    historyTarget,
    openFromKeyboard,
    runLineAction,
    toggleIgnore,
  };
}
