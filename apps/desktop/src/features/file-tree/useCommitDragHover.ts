import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useLayoutStore } from "@/stores/layoutStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { activeFileDrag, currentFileDrag, matchesFileDrag, staysInDropTarget } from "./fileDrag";

/** Both navigation layouts reveal the same drop targets, even after viewing a stash. */
export function useCommitDragHover() {
  const workspace = useWorkspaceStore();
  const layout = useLayoutStore();
  const pending = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  function showChanges() {
    layout.commitContent = "changes";
    layout.showLeftTab("commit");
  }
  function currentDrag() {
    return currentFileDrag(
      workspace.folderPath,
      workspace.navigationToken(),
      workspace.appliedOpenToken(),
    );
  }
  function cancel() {
    clearTimeout(timer);
    timer = undefined;
    pending.value = false;
  }
  function hover(event: DragEvent) {
    const source = currentDrag();
    if (!source || !matchesFileDrag(event)) {
      cancel();
      return;
    }
    event.preventDefault();
    if (pending.value || (layout.activeLeftTab === "commit" && layout.commitContent === "changes"))
      return;
    pending.value = true;
    timer = setTimeout(() => {
      cancel();
      if (currentDrag() === source) showChanges();
    }, 450);
  }
  watch(
    [
      activeFileDrag,
      () => workspace.folderPath,
      () => workspace.navigationToken(),
      () => workspace.appliedOpenToken(),
    ],
    cancel,
    { flush: "sync" },
  );
  onBeforeUnmount(cancel);

  const commitDrag = computed(() => ({
    class: pending.value ? "ring-1 ring-inset ring-ring" : "",
    onDragenter: hover,
    onDragover: hover,
    onDragleave(event: DragEvent) {
      if (!staysInDropTarget(event)) cancel();
    },
    onDrop(event: DragEvent) {
      event.preventDefault();
      cancel();
    },
  }));
  return { commitDrag, showChanges };
}
