import { computed, onBeforeUnmount, ref, shallowRef, watch, type ComputedRef } from "vue";
import { useI18n } from "vue-i18n";
import { Compartment } from "@codemirror/state";
import { gutter, GutterMarker, type BlockInfo, type EditorView } from "@codemirror/view";
import { getBackend, type BlameLine } from "@/lib/backend";
import { markContextHandled } from "@/lib/contextMenu";
import { writeClipboardText } from "@/lib/clipboard";
import { toast } from "@/composables/useToast";
import { formatErrorMessage } from "@/lib/errors";
import type { FileViewerTab } from "@/stores/fileViewerStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useLayoutStore } from "@/stores/layoutStore";
import { useLogStore } from "@/stores/logStore";

class Annotation extends GutterMarker {
  constructor(
    readonly item: BlameLine,
    readonly local: string,
    readonly jump: (sha: string) => void,
  ) {
    super();
  }
  eq(other: Annotation) {
    return this.item === other.item;
  }
  toDOM() {
    const row = document.createElement("button");
    const { author, authorTime, sha, summary, originalPath, notCommitted } = this.item;
    row.type = "button";
    row.dataset.blameLine = String(this.item.line);
    row.className =
      "block w-56 truncate px-2 text-left text-xs leading-[inherit] aria-disabled:cursor-default aria-disabled:text-muted-foreground aria-[disabled=false]:cursor-pointer aria-[disabled=false]:hover:bg-accent";
    row.tabIndex = -1;
    row.setAttribute("aria-disabled", String(notCommitted));
    row.textContent = notCommitted
      ? this.local
      : [sha.slice(0, 7), new Date(authorTime * 1000).toLocaleDateString(), author].join("  ");
    row.title = notCommitted
      ? this.local
      : [summary, author, new Date(authorTime * 1000).toLocaleString(), originalPath, sha].join(
          "\n",
        );
    if (!notCommitted) row.onclick = () => this.jump(sha);
    return row;
  }
}

export function useFileBlame(
  tab: ComputedRef<FileViewerTab | undefined>,
  editor: () => EditorView | null,
) {
  const workspace = useWorkspaceStore();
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
    return file?.dirty ? t("blame.save") : "";
  });

  function closeMenu() {
    menu.value = null;
  }
  function openMenu(x: number, y: number, number?: number) {
    if (!available.value || !editor()) return;
    const line = number && displayed?.current() ? displayed.lines[number - 1] : undefined;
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
      const row =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-blame-line]")
          : null;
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
  function clear() {
    closeMenu();
    generation++;
    busy.value = false;
    error.value = "";
    if (displayed) {
      displayed = null;
      editor()?.dispatch({ effects: slot.reconfigure([]) });
    }
  }
  function close() {
    active.value = false;
    clear();
  }
  async function load() {
    clear();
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
    const token = generation;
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
      const local = t("blame.local");
      const jumpHere = (sha: string) => {
        if (current()) jump(sha);
      };
      view.dispatch({
        effects: slot.reconfigure(
          gutter({
            class: "cm-blame",
            domEventHandlers: gutterEvents,
            lineMarker(v, block) {
              const line = lines[v.state.doc.lineAt(block.from).number - 1];
              return line ? new Annotation(line, local, jumpHere) : null;
            },
          }),
        ),
      });
    } catch (reason) {
      if (current()) error.value = formatErrorMessage(reason);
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
