import { watch } from "vue";
import { closeDialog, openDialog, useDialogState } from "@/composables/useDialog";
import { toast } from "@/composables/useToast";
import CredentialDialog, {
  type CredentialDialogResult,
} from "@/features/sync/CredentialDialog.vue";
import { getBackend } from "@/lib/backend";
import { formatErrorMessage } from "@/lib/errors";
import { isAuthError, parseAuthTarget } from "@/lib/auth";
import { useBranchesStore } from "@/stores/branchesStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { i18n } from "@/i18n";

export type AuthPromptOpts = {
  error?: unknown;
  /** Explicit null means the operation has no known URL; use the Git error. */
  url?: string | null;
  title?: string;
};

/**
 * Open the in-app credential dialog, persist via askpass session (+ optional
 * credential helper), and return whether the caller should retry the op.
 */
export async function promptCredentials(opts: AuthPromptOpts = {}): Promise<boolean> {
  const ws = useWorkspaceStore();
  const branches = useBranchesStore();
  const settings = useSettingsStore();

  const errText = opts.error != null ? formatErrorMessage(opts.error) : null;
  const remoteUrl =
    opts.url === undefined
      ? branches.remotes[0]?.fetchUrl ?? branches.remotes[0]?.pushUrl ?? null
      : opts.url;
  const fromErr = errText ? parseAuthTarget(errText) : null;
  const fromUrl = remoteUrl ? parseAuthTarget(remoteUrl) : null;

  const url = fromUrl?.url ?? fromErr?.url ?? remoteUrl;
  const host = fromUrl?.host ?? fromErr?.host ?? null;
  const protocol = fromUrl?.protocol ?? fromErr?.protocol ?? "https";
  const username = fromErr?.username ?? fromUrl?.username ?? "";

  const path = ws.repoPath;
  const navigation = ws.navigationToken();
  const current = () => ws.repoPath === path && ws.navigationToken() === navigation;
  const pending = openDialog<CredentialDialogResult>(CredentialDialog, {
    title: opts.title ?? i18n.global.t("auth.title"),
    message: i18n.global.t("auth.hint"),
    url,
    host,
    protocol,
    username,
    errorText: errText,
  });

  const dialogId = useDialogState().value!.id;
  const stop = watch(current, () => closeDialog(null, dialogId), { flush: "sync", once: true });
  const result = await pending.finally(stop);
  if (!result?.retry || !current()) return false;

  const storeHelper = result.storeHelper && (settings.settings?.git?.useCredentialHelper ?? true);

  const saved = await getBackend().credentialSessionSet({
    path,
    protocol,
    host,
    username: result.username,
    password: result.password,
    storeHelper,
    url,
  });

  if (!current()) return false;
  if (storeHelper && !saved.storedHelper) {
    // The current retry can still use the in-memory askpass session, but make
    // a failed persistent save visible instead of implying future reuse.
    toast({
      title: String(i18n.global.t("auth.storeFailedTitle")),
      description: String(i18n.global.t("auth.storeFailedBody")),
      persistent: true,
    });
  }

  return true;
}

/** If `err` is auth-related, prompt for credentials and report whether to retry. */
export async function handleAuthFailure(
  err: unknown,
  opts: Omit<AuthPromptOpts, "error"> = {},
): Promise<boolean> {
  if (!isAuthError(err)) return false;
  return promptCredentials({ ...opts, error: err });
}
