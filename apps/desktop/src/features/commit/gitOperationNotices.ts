import { i18n } from "@/i18n";
import type { CommitResult } from "@/lib/backend";
import type { ToastItem } from "@/composables/useToast";

export function describeGitPaths(paths: readonly string[]) {
  const count = new Set(paths).size;
  if (count === 0) return undefined;
  if (count === 1) return paths[0];
  return i18n.global.t("notifications.filesAffected", count);
}

export function commitNotice(result: CommitResult): Omit<ToastItem, "id"> {
  const details = [result.subject.trim(), result.sha.slice(0, 7)].filter(Boolean).join(" · ");
  return {
    title: i18n.global.t(result.amended ? "commit.amended" : "commit.succeeded"),
    description: [details, result.warning].filter(Boolean).join("\n") || undefined,
    tone: result.warning ? "warning" : "success",
    persistent: !!result.warning,
  };
}
