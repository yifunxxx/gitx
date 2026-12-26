import { shallowRef } from "vue";
import { workspacePathKey } from "@/lib/workspacePath";

export const FILE_DRAG_TYPE = "application/x-gitx-project-files";
export type FileDrag = {
  folder: string;
  navigation: number;
  applied: number | null;
  paths: string[];
};
// Only drags initiated in this window are accepted. External DataTransfer text
// must never authorize workspace mutations.
export const activeFileDrag = shallowRef<FileDrag | null>(null);
let transferType: string | undefined;
let cleanup: (() => void) | undefined;
export function startFileDrag(event: DragEvent, source: FileDrag) {
  endFileDrag();
  if (!event.dataTransfer || event.defaultPrevented || !source.paths.length) {
    event.preventDefault();
    return;
  }
  // During dragover the browser exposes types, but not data. Give each drag
  // its own marker so neither paths nor an old transfer can start a new move.
  const type = FILE_DRAG_TYPE + "-" + crypto.randomUUID();
  event.dataTransfer.effectAllowed = "copyMove";
  event.dataTransfer.setData(type, "files");

  // A canceled dragstart never delivers dragend. Check after propagation and
  // also release a lost gesture when the window or pointer changes hands.
  const controller = new AbortController();
  const { signal } = controller;
  window.addEventListener("blur", endFileDrag, { signal });
  window.addEventListener("pagehide", endFileDrag, { signal });
  window.addEventListener("pointerdown", endFileDrag, { capture: true, signal });
  const timer = window.setTimeout(() => {
    if (event.defaultPrevented && activeFileDrag.value === source) endFileDrag();
  }, 0);
  cleanup = () => {
    window.clearTimeout(timer);
    controller.abort();
  };
  transferType = type;
  activeFileDrag.value = source;
}
export function matchesFileDrag(event: DragEvent) {
  return !!transferType && !!event.dataTransfer?.types.includes(transferType);
}
// Moving from the button background into its SVG, label or badge also emits
// dragleave. Only leaving the entire target should cancel a pending hover.
export function staysInDropTarget(event: DragEvent) {
  return (
    event.currentTarget instanceof Node &&
    event.relatedTarget instanceof Node &&
    event.currentTarget.contains(event.relatedTarget)
  );
}
export function endFileDrag() {
  cleanup?.();
  cleanup = undefined;
  transferType = undefined;
  activeFileDrag.value = null;
}
export function currentFileDrag(folder: string | null, navigation: number, applied: number | null) {
  const source = activeFileDrag.value;
  return source &&
    source.folder === folder &&
    source.navigation === navigation &&
    source.applied === applied
    ? source
    : null;
}
export function validFileDrop(paths: string[], directory: string, copy: boolean, folder: string) {
  const key = (path: string) => workspacePathKey(`${folder}/${path}`);
  const target = key(directory);
  return (
    paths.length > 0 &&
    paths.every((path) => {
      const source = key(path);
      if (target === source || target.startsWith(`${source}/`)) return false;
      const parent = path.split("/").slice(0, -1).join("/");
      return copy || key(parent) !== target;
    })
  );
}
