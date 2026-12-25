import { computed, onBeforeUnmount, ref, watch, type ComputedRef } from "vue";
import { useI18n } from "vue-i18n";
import { Compartment } from "@codemirror/state";
import { gutter, GutterMarker, type EditorView } from "@codemirror/view";
import { getBackend, type BlameLine } from "@/lib/backend";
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
    row.className =
      "block w-56 truncate px-2 text-left text-xs leading-[inherit] enabled:cursor-pointer enabled:hover:bg-accent";
    row.disabled = notCommitted;
    row.textContent = notCommitted
      ? this.local
      : [sha.slice(0, 7), new Date(authorTime * 1000).toLocaleDateString(), author].join("  ");
    row.title = notCommitted
      ? this.local
      : [summary, author, new Date(authorTime * 1000).toLocaleString(), originalPath, sha].join(
          "\n",
        );
    row.onclick = () => this.jump(sha);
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
  function clear() {
    generation++;
    busy.value = false;
    error.value = "";
    editor()?.dispatch({ effects: slot.reconfigure([]) });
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
    if (!active.value || !available.value || !view || !file || file.dirty || !path || !repoId)
      return;
    const token = generation;
    const filePath = file.path;
    const doc = view.state.doc;
    const current = () =>
      token === generation &&
      editor() === view &&
      view.state.doc === doc &&
      file.path === filePath &&
      !file.dirty &&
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
      const jump = (sha: string) => {
        if (!current()) return;
        const layout = useLayoutStore();
        layout.showTool("git");
        layout.activeBottomTab = "log";
        useLogStore().annotationTarget = { sha };
      };
      const local = t("blame.local");
      view.dispatch({
        effects: slot.reconfigure(
          gutter({
            class: "cm-blame",
            lineMarker(v, block) {
              const line = lines[v.state.doc.lineAt(block.from).number - 1];
              return line ? new Annotation(line, local, jump) : null;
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
      () => workspace.repoId,
      () => workspace.repoPath,
      () => workspace.navigationToken(),
    ],
    () => {
      if (active.value) close();
    },
  );
  watch(ignore, () => {
    if (active.value) void load();
  });
  onBeforeUnmount(() => {
    generation++;
  });
  function toggle() {
    if (active.value) return close();
    active.value = true;
    void load();
  }
  return { available, slot, active, ignore, busy, error, toggle, load };
}
