import { createWorkspaceOpen } from "@/composables/useWorkspaceOpen";
import { toast } from "@/composables/useToast";
import { getBackend } from "@/lib/backend";
import { formatErrorMessage } from "@/lib/errors";
import { isTauri } from "@/lib/utils";
import { useWorkspaceStore } from "@/stores/workspaceStore";

/**
 * Reopen every project from the previous session on a cold start.
 * Missing paths are skipped with a visible notice; they must not block startup.
 */
export async function restoreSessionWorkspaces(
  t: (key: string, values?: Record<string, unknown>) => string,
): Promise<void> {
  if (!isTauri()) return;

  let paths: string[] = [];
  try {
    const res = await getBackend().sessionTakeRestore();
    paths = res.paths ?? [];
  } catch (error) {
    toast({ title: formatErrorMessage(error) });
    return;
  }
  if (!paths.length) return;

  const workspace = useWorkspaceStore();
  let openedHere = false;

  for (const path of paths) {
    try {
      if (!openedHere) {
        await createWorkspaceOpen(t).openRecent(path, { forceHere: true });
        if (workspace.folderPath) {
          openedHere = true;
          continue;
        }
        toast({
          title: t("welcome.sessionPathMissing"),
          description: path,
        });
        continue;
      }
      await getBackend().appOpenNewWindow(path);
    } catch (error) {
      toast({
        title: t("welcome.sessionPathMissing"),
        description: path || formatErrorMessage(error),
      });
    }
  }
}
