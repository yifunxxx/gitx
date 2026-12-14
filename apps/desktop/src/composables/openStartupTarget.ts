import { createWorkspaceOpen } from "@/composables/useWorkspaceOpen";
import type { StartupOpenTarget } from "@/lib/backend";
import { sameWorkspacePath } from "@/lib/workspacePath";
import { useFileTreeStore } from "@/stores/fileTreeStore";
import { useFileViewerStore } from "@/stores/fileViewerStore";
import { useLayoutStore } from "@/stores/layoutStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

/** Open a drag/argv target in this window; optionally reveal and edit a file. */
export async function openStartupTarget(
  target: StartupOpenTarget,
  t: (key: string) => string,
): Promise<void> {
  const workspace = useWorkspaceStore();
  const layout = useLayoutStore();
  const files = useFileTreeStore();
  const viewer = useFileViewerStore();
  const alreadyOpen = sameWorkspacePath(workspace.folderPath, target.path);

  if (!alreadyOpen) {
    await createWorkspaceOpen(t).openRecent(target.path, { forceHere: true });
  }

  const focus = target.focusFile?.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!focus || !workspace.folderPath) return;

  layout.leftOpen = true;
  layout.activeLeftTab = "file";
  layout.activeEditorKind = "file";
  await viewer.open(focus);
  await files.revealPath(focus);
}
