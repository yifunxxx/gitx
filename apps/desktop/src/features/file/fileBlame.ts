import { computed, onBeforeUnmount, ref, shallowRef, watch, type ComputedRef } from "vue";
import { useI18n } from "vue-i18n";
import { Compartment } from "@codemirror/state";
import { gutter, type BlockInfo, type EditorView } from "@codemirror/view";
import { getBackend, type BlameLine } from "@/lib/backend";
import { markContextHandled } from "@/lib/contextMenu";
import { writeClipboardText } from "@/lib/clipboard";
import { toast } from "@/composables/useToast";
import { formatErrorMessage } from "@/lib/errors";
import type { FileViewerTab } from "@/stores/fileViewerStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useChangesStore } from "@/stores/changesStore";
import { useLayoutStore } from "@/stores/layoutStore";
import { useLogStore } from "@/stores/logStore";
import { annotationRow, blameMarkers, highlightCommit } from "./blameAnnotations";
import "./blameAnnotations.css";

export function useFileBlame(
  tab: ComputedRef<FileViewerTab | undefined>,
  editor: () => EditorView | null,
) {
  const workspace = useWorkspaceStore();
  const changes = useChangesStore();
  const { t } = useI18n();
  const slot = new Compartment();
  const active = ref(false);
  const ignore = ref(false);
  const busy = ref(false);
  const error = ref("");
  const menu = shallowRef<{ x: number; y: number; line?: BlameLine } | null>(null);
  let displayed: { lines: BlameLine[]; current: () => boolean } | null = null;
  let generation = 0;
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
  const blockedReason = computed(() => {
    const file = tab.value;
    if (file?.saving) return t("editor.saving");
    if (file?.restorePending || file?.fileOperationPending) return t("blame.wait");
    if (file?.dirty) return t("blame.save");
    if (!file || !available.value) return "";
    if (!file.baseline) return t("blame.empty");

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

  function closeMenu() {
    menu.value = null;
  }
  function openMenu(x: number, y: number, number?: number) {
    if (!available.value || !editor()) return;
    const line =
      number && (busy.value || displayed?.current()) ? displayed?.lines[number - 1] : undefined;
    menu.value = { x, y, line };
  }
  const gutterEvents = {
    mousedown(_view: EditorView, _block: BlockInfo, event: Event) {
      // Leave the selection, including multiple ranges, exactly where it was.
      return available.value && event instanceof MouseEvent && event.button === 2;
    },
    contextmenu(view: EditorView, _block: BlockInfo, event: Event) {
      if (!available.value || view !== editor() || !(event instanceof MouseEvent)) return false;
      markContextHandled(event);
      const row = annotationRow(event);
      openMenu(event.clientX, event.clientY, Number(row?.dataset.blameLine));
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
    const line = menu.value?.line;
    closeMenu();
    if (
      !line ||
      line.notCommitted ||
      !displayed?.current() ||
      displayed.lines[line.line - 1] !== line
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
  function removeGutter() {
    if (displayed) {
      displayed = null;
      editor()?.dispatch({ effects: slot.reconfigure([]) });
    }
  }
  function close() {
    active.value = false;
    closeMenu();
    generation++;
    busy.value = false;
    error.value = "";
    removeGutter();
  }
  async function load() {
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
    error.value = "";
    const filePath = file.path;
    const doc = view.state.doc;
    const current = () =>
      token === generation &&
      editor() === view &&
      view.state.doc === doc &&
      file.path === filePath &&
      !blockedReason.value &&
      available.value &&
      workspace.repoPath === path &&
      workspace.repoId === repoId;
    busy.value = true;
    try {
      const backend = getBackend();
      const { lines } = await backend.blameFile({
        path,
        repoId,
        filePath,
        rev: "WORKTREE",
        ignoreWhitespace: ignore.value,
      });
      if (!current()) return;
      const disk = await backend.fsReadFile({ folderPath: path, filePath });
      if (!current()) return;
      if (
        disk !== file.baseline ||
        lines.length !== doc.lines - Number(!doc.line(doc.lines).length) ||
        lines.some((line, i) => line.line !== i + 1)
      )
        throw new Error(t("blame.changed"));
      if (!lines.length) throw new Error(t("blame.empty"));
      displayed = { lines, current };
      // A right click during refresh keeps its line number, never its old revision.
      const target = menu.value;
      if (target?.line) openMenu(target.x, target.y, target.line.line);
      view.dispatch({
        effects: slot.reconfigure(
          gutter({
            class: "cm-blame",
            domEventHandlers: {
              ...gutterEvents,
              click(_view, _block, event) {
                const row = annotationRow(event);
                if (!row || !current()) return false;
                const line = lines[Number(row.dataset.blameLine) - 1];
                if (line && !line.notCommitted) jump(line.sha);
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
            lineMarker: blameMarkers(lines, t("blame.local")),
          }),
        ),
      });
    } catch (reason) {
      if (current()) {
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
      if (token === generation) busy.value = false;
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
    () => {
      closeMenu();
      if (active.value) close();
    },
  );
  watch(
    () => active.value && !!blockedReason.value,
    (blocked) => {
      if (blocked) close();
    },
  );
  watch(ignore, () => {
    if (active.value) void load();
  });
  onBeforeUnmount(() => {
    generation++;
    displayed = null;
    closeMenu();
  });
  function toggle() {
    closeMenu();
    if (active.value) return close();
    if (!available.value || blockedReason.value || !editor()) return;
    active.value = true;
    void load();
  }
  function toggleIgnore() {
    closeMenu();
    if (active.value && !busy.value) ignore.value = !ignore.value;
  }
  return {
    available,
    blockedReason,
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
    openFromKeyboard,
    runLineAction,
    toggleIgnore,
  };
}
