import { computed, shallowRef, watch } from "vue";
import { useRepositoryAction } from "@/composables/useRepositoryAction";
import { getBackend, type FileChange } from "@/lib/backend";
import type { ChangedFile } from "@/lib/backend/bindings";
import { useChangesStore } from "@/stores/changesStore";
import { useCommitStore } from "@/stores/commitStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

export type AmendTree =
  | { state: "loading" | "error" }
  | { state: "ready"; sha: string; parent: string; subject: string; files: FileChange[] };

function historicalFile(file: ChangedFile): FileChange {
  const status = file.status[0] ?? "M";
  const kind = { A: "added", D: "deleted", R: "renamed", C: "copied", T: "typechange" } as const;
  return { path: file.path, origPath: file.origPath, indexStatus: status,
    worktreeStatus: ".", kind: kind[status as keyof typeof kind] ?? "modified" };
}

export function useAmendTree() {
  const workspace = useWorkspaceStore();
  const commit = useCommitStore();
  const changes = useChangesStore();
  const capture = useRepositoryAction();
  const preview = shallowRef<AmendTree | null>(null);
  watch([
    () => commit.amend, () => commit.earlierAmend,
    () => workspace.repoPath, () => workspace.repoId, () => workspace.isRepo,
    () => workspace.navigationToken(), () => changes.snapshot?.branch.head,
  ], ([amend, earlier], _, cleanup) => {
    const owner = capture();
    preview.value = null;
    if (!amend || !owner.path || !owner.current()) return;
    const path = owner.path;
    let active = true;
    cleanup(() => { active = false; });
    const current = () => active && owner.current();
    preview.value = { state: "loading" };
    void (async () => {
      const backend = getBackend();
      const [info, head] = await Promise.all([
        backend.logCommitDetails({ path, sha: earlier?.target.oid ?? "HEAD" }),
        earlier ? backend.logCommitDetails({ path, sha: "HEAD" }) : null,
      ]);
      if (!current()) return;
      if (earlier && head?.sha !== earlier.target.expectedHead.oid) {
        preview.value = null;
        return;
      }
      const files = await backend.logChangedFiles({ path, sha: info.sha });
      if (current()) preview.value = { state: "ready", sha: info.sha, parent: info.parents[0] ?? "EMPTY",
        subject: info.subject, files: files.map(historicalFile) };
    })().catch(() => { if (current()) preview.value = { state: "error" }; });
  }, { immediate: true, flush: "sync" });
  return computed(() => preview.value);
}
