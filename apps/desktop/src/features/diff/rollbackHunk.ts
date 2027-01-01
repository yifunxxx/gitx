import { getBackend, type HunksReq } from "@/lib/backend";
import { beginWorktreeRestore } from "@/stores/worktreeRestoreEditors";
import { confirmDialog } from "@/composables/useConfirm";
import { i18n } from "@/i18n";

/** Keep open editors protected until they contain the successful disk result. */
export async function rollbackHunk(req: HunksReq, applied: () => void, beforeWrite: () => boolean) {
  const preview = req.expectedHunks ?? [];
  const addition = preview.length === 1 && preview[0]!.oldStart === 0 && preview[0]!.oldLines === 0;
  if (addition && !(await confirmDialog({ title: i18n.global.t("diff.revertHunk"),
    message: i18n.global.t("diff.revertAdditionConfirm", { path: req.filePath }), destructive: true }))) return false;
  if (!beforeWrite()) return false;
  const lock = beginWorktreeRestore(req.path, [req.filePath]);
  try {
    await getBackend().revertHunks(req);
    applied();
    await lock.refresh(req.filePath, addition);
    return true;
  } finally {
    lock.release();
  }
}
