import { ref } from "vue";
import { dismissToast, toast } from "@/composables/useToast";
import { i18n } from "@/i18n";
import { formatErrorMessage } from "@/lib/errors";
import { useBranchesStore } from "@/stores/branchesStore";
import { useLogStore } from "@/stores/logStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

/** Recovery outlives its menu, but never the repository navigation that created it. */
export function notifyBranchDeleted(name: string, sha?: string) {
  const workspace = useWorkspaceStore();
  const branches = useBranchesStore();
  const log = useLogStore();
  const path = workspace.repoPath;
  const repoId = workspace.repoId;
  const navigation = workspace.navigationToken();
  const restoring = ref(false);
  const current = () => !!path && workspace.isRepo && workspace.repoPath === path
    && workspace.repoId === repoId && workspace.navigationToken() === navigation;

  const id = toast({
    title: i18n.global.t("branches.deleted", { name }),
    description: sha ? `SHA ${sha.slice(0, 7)}` : undefined,
    persistent: true,
    action: sha ? {
      label: i18n.global.t("branches.restore"),
      disabled: () => restoring.value || !current(),
      onClick: () => {
        if (restoring.value || !current()) return false;
        restoring.value = true;
        void restore(sha);
        // Keep the original action until the write succeeds so failures can retry.
        return false;
      },
    } : undefined,
  });

  async function restore(savedSha: string) {
    try {
      await branches.restoreBranch(name, savedSha);
      if (!current()) return;
      dismissToast(id);
      toast({ title: i18n.global.t("branches.restored", { name }) });
      try {
        await log.load(true);
      } catch (error) {
        if (current()) toast({ title: i18n.global.t("branches.restoreRefreshFailed"), description: formatErrorMessage(error) });
      }
    } catch (error) {
      if (current()) toast({ title: i18n.global.t("branches.restoreFailed"), description: formatErrorMessage(error) });
    } finally {
      restoring.value = false;
    }
  }
}
