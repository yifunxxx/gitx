import { defineStore } from "pinia";
import { ref, watch, type Ref } from "vue";
import { getBackend } from "@/lib/backend";
import type { PushPreview, UpdateInfo, UpdateMethod } from "@/lib/backend";
import { useWorkspaceStore } from "./workspaceStore";
import { useBranchesStore } from "./branchesStore";
import { useChangesStore } from "./changesStore";
import { useLogStore } from "./logStore";
import { useLayoutStore } from "./layoutStore";
import { useJobsStore } from "./jobsStore";
import { toast } from "@/composables/useToast";
import { beginOperationNotice } from "@/lib/operationNotice";
import { formatErrorMessage, invokeErrorCode } from "@/lib/errors";
import { handleAuthFailure } from "@/composables/useCredentials";
import { isAuthError } from "@/lib/auth";
import { i18n } from "@/i18n";
import { submoduleFeedback } from "@/lib/submoduleFeedback";
import { useConflictsStore } from "./conflictsStore";
import { useRewriteStore } from "./rewriteStore";
import { timedAsync } from "@/lib/longTaskLog";
import { openDialog } from "@/composables/useDialog";
import { useStashShelfStore } from "./stashShelfStore";

export const useSyncStore = defineStore("sync", () => {
  const lastUpdate = ref<UpdateInfo | null>(null);
  const pushing = ref(false);
  const updating = ref(false);
  const pulling = ref(false);
  const workspace = useWorkspaceStore();
  const generation = ref(0);
  watch(
    [() => workspace.repoPath, () => workspace.navigationToken()],
    () => {
      ++generation.value;
      lastUpdate.value = null;
    },
    { flush: "sync" },
  );

  async function afterSync(request = generation.value) {
    if (request !== generation.value) return;
    await useBranchesStore().refresh();
    if (request !== generation.value) return;
    await useChangesStore().refresh();
    if (request !== generation.value) return;
    await useLogStore().load(true, true);
    if (request !== generation.value) return;
    await useStashShelfStore().refresh();
  }

  async function runWithAuth<T>(
    busy: Ref<boolean>,
    jobTitle: string,
    failureTitle: string,
    run: (jobId: string) => Promise<T>,
    remoteUrl: string | null | (() => string | null),
    request: number,
    message?: string,
    reportExpected?: (error: unknown) => boolean,
  ) {
    const jobs = useJobsStore();
    const current = () => request === generation.value;
    function reportFailure(error: unknown) {
      if (current() && !reportExpected?.(error))
        toast({ title: failureTitle, description: formatErrorMessage(error), persistent: true });
    }
    async function tracked<R>(operation: (id: string) => Promise<R>) {
      if (busy.value || !current()) return;
      busy.value = true;
      const id = jobs.begin(jobTitle, message);
      const clearNotice = beginOperationNotice(jobTitle);
      try {
        return await operation(id);
      } finally {
        busy.value = false;
        jobs.finished(id);
        clearNotice();
      }
    }

    return tracked(async (id) => {
      try {
        return await run(id);
      } catch (error) {
        if (!current() || reportExpected?.(error)) throw error;
        // Resolve once after recovery refreshes the refs, and keep the same
        // target when the user reopens this prompt from its error toast.
        const url = typeof remoteUrl === "function" ? remoteUrl() : remoteUrl;
        const prompt = () => handleAuthFailure(error, { title: i18n.global.t("auth.title"), url });
        try {
          if (await prompt() && current()) return await run(id);
        } catch (retryError) {
          reportFailure(retryError);
          throw retryError;
        }
        if (!current()) throw error;
        toast({
          title: failureTitle,
          description: formatErrorMessage(error),
          persistent: true,
          action: isAuthError(error)
            ? {
                label: String(i18n.global.t("auth.enterCredentials")),
                disabled: () => busy.value || !current(),
                onClick: () => {
                  if (busy.value || !current()) return false;
                  void tracked(async (retryId) => {
                    if (await prompt() && current()) await run(retryId);
                  }).catch(reportFailure);
                },
              }
            : undefined,
        });
        throw error;
      }
    });
  }

  async function pull(opts: {
    remote: string;
    branch: string;
    rebase?: boolean;
    ffOnly?: boolean;
    noFf?: boolean;
    squash?: boolean;
    noCommit?: boolean;
    noVerify?: boolean;
  }) {
    const ws = useWorkspaceStore();
    if (pulling.value) return;
    if (!ws.repoPath) {
      toast({ title: "Pull failed", description: "No repository open" });
      return;
    }
    const path = ws.repoPath;
    const request = generation.value;
    const url = useBranchesStore().remotes.find((r) => r.name === opts.remote)?.fetchUrl ?? null;
    const run = async () => {
      const result = await getBackend().pullRun({
        path,
        remote: opts.remote,
        branch: opts.branch,
        rebase: !!opts.rebase,
        ffOnly: !!opts.ffOnly,
        noFf: !!opts.noFf,
        squash: !!opts.squash,
        noCommit: !!opts.noCommit,
        noVerify: !!opts.noVerify,
      });
      if (request !== generation.value) return result;
      const message = i18n.global.t(
        !result.updated
          ? "syncUi.upToDate"
          : result.oldHead === result.newHead
            ? "syncUi.commitRequired"
            : "syncUi.pulled",
      );
      if (result.updated) {
        lastUpdate.value = {
          oldHead: result.oldHead,
          newHead: result.newHead,
          strategy: result.strategy,
          updatedFiles: result.updatedFiles,
          commits: result.commits,
          message,
          submodules: null,
          submoduleError: null,
        };
        useLayoutStore().activeBottomTab = "update";
        useLayoutStore().bottomOpen = true;
      }
      toast({ title: message });
      await afterSync(request);
      return result;
    };
    return runWithAuth(
      pulling,
      `${i18n.global.t("syncUi.pulling")} ${opts.remote}/${opts.branch}`,
      "Pull failed",
      run,
      url,
      request,
    );
  }

  async function updateProject(strategy: UpdateMethod) {
    const ws = useWorkspaceStore();
    if (updating.value) return;
    if (!ws.repoPath) {
      toast({ title: "Update Project failed", description: "No repository open" });
      return;
    }
    const path = ws.repoPath;
    const request = generation.value;
    const url = () => {
      const branches = useBranchesStore();
      if (!branches.hasFreshRefs()) return null;
      const remote = branches.refs?.local.find((ref) => ref.isHead)?.upstreamRemote;
      return branches.remotes.find((entry) => entry.name === remote)?.fetchUrl ?? null;
    };
    const jobs = useJobsStore();
    const run = async (jobId: string) => {
      jobs.progress(jobId, { message: String(i18n.global.t("syncUi.updateProgress")) });
      const info = await getBackend()
        .updateProjectRun({
          path,
          strategy,
        })
        .catch(async (error) => {
          // An update can stop after changing HEAD, creating conflicts or saving
          // local work. Publish that state before showing the recovery message.
          // Prefer op-state refresh first so AppliedNeedsDrop stashes are cleared.
          if (request === generation.value) {
            await Promise.allSettled([
              useRewriteStore().refreshOpState(),
              useConflictsStore().refresh(),
              afterSync(request),
            ]);
          }
          throw error;
        });
      if (request !== generation.value) return info;
      lastUpdate.value = info;
      const moduleFeedback = info.submodules ? submoduleFeedback(info.submodules) : null;
      const attention = !!info.submoduleError || !!moduleFeedback?.persistent;
      const modulesChanged = info.submodules?.items.some(
        (item) => item.updated && item.oldSha !== item.newSha,
      );
      if (info.oldHead !== info.newHead || attention || modulesChanged) {
        useLayoutStore().activeBottomTab = "update";
        useLayoutStore().bottomOpen = true;
        toast({
          title: attention
            ? i18n.global.t("syncUi.updateSubmodulesIncomplete")
            : info.oldHead === info.newHead && modulesChanged
              ? moduleFeedback!.title
              : info.message,
          description: info.submoduleError || moduleFeedback?.description,
          persistent: true,
        });
      } else {
        toast({ title: info.message || "All files are up-to-date" });
      }
      await afterSync(request);
      return info;
    };
    function reportUpdateAttention(error: unknown) {
      const code = invokeErrorCode(error);
      if (code === "untrackedWouldBeOverwritten") {
        toast({
          title: i18n.global.t("syncUi.untrackedUpdateBlocked"),
          description: i18n.global.t("syncUi.untrackedUpdateHelp"),
          persistent: true,
        });
        return true;
      }
      if (code !== "mergeConflict" || typeof error !== "object" || !error || !("args" in error)) return false;
      const args = error.args as { updatePaused?: boolean; updateRestoreConflict?: boolean; stash?: string } | null;
      if (!args?.updateRestoreConflict && !args?.updatePaused) return false;
      const current = () => request === generation.value;
      toast({
        title: i18n.global.t(args.updatePaused ? "syncUi.updatePaused" : "syncUi.updateRestoreConflicts"),
        description: i18n.global.t(args.updatePaused ? "syncUi.updatePausedHelp" : "syncUi.updateRestoreConflictHelp", { stash: args.stash }),
        persistent: !args.updatePaused,
        action: {
          label: i18n.global.t("actions.resolveConflicts"),
          disabled: () => !current(),
          onClick: () => {
            if (!current()) return false;
            void import("@/features/merge/ConflictsDialog.vue").then(({ default: ConflictsDialog }) => {
              if (current()) return openDialog(ConflictsDialog, {});
            }).catch((error) => {
              if (current()) toast({ title: formatErrorMessage(error), tone: "error" });
            });
          },
        },
      });
      return true;
    }
    return runWithAuth(
      updating,
      String(i18n.global.t("syncUi.updatingProject")),
      "Update Project failed",
      run,
      url,
      request,
      String(i18n.global.t("syncUi.fetching")),
      reportUpdateAttention,
    );
  }

  async function previewPush(
    remote?: string,
    branch?: string,
    remoteBranch?: string,
  ): Promise<PushPreview | null> {
    const ws = useWorkspaceStore();
    if (!ws.repoPath) return null;
    return getBackend().pushPreview({
      path: ws.repoPath,
      remote: remote ?? null,
      branch: branch ?? null,
      remoteBranch: remoteBranch ?? null,
    });
  }

  async function push(opts: {
    remote: string;
    branch: string;
    remoteBranch?: string;
    setUpstream: boolean;
    forceWithLease: boolean;
    pushTags?: string | null;
  }) {
    const ws = useWorkspaceStore();
    if (pushing.value) return;
    if (!ws.repoPath) {
      toast({ title: "Push failed", description: "No repository open" });
      return;
    }
    const path = ws.repoPath;
    const request = generation.value;
    const remote = useBranchesStore().remotes.find((r) => r.name === opts.remote);
    const url = remote?.pushUrl ?? remote?.fetchUrl ?? null;
    const run = async () => {
      const result = await timedAsync("Git push IPC", () => getBackend().pushRun({
        path,
        remote: opts.remote,
        branch: opts.branch,
        remoteBranch: opts.remoteBranch ?? null,
        setUpstream: opts.setUpstream,
        forceWithLease: opts.forceWithLease,
        pushTags: opts.pushTags ?? null,
      }));
      if (request !== generation.value) return result;
      if (result.rejected) {
        toast({
          title: "Push rejected",
          description: result.message,
          persistent: true,
        });
      } else {
        toast({ title: result.message });
      }
      if (!result.rejected) {
        const refresh = (label: string, read: () => Promise<unknown>) =>
          Promise.resolve().then(() => request === generation.value ? timedAsync(label, read) : undefined);
        // A push changes refs (including upstream and followed tags), but does
        // not alter the index, working files or stash/shelf collections.
        void Promise.allSettled([
          refresh("Push refs refresh", () => useBranchesStore().refresh()),
          refresh("Push status refresh", () => useChangesStore().refresh(true)),
          refresh("Push log refresh", () => useLogStore().load(true, true)),
        ]);
      }
      return result;
    };
    return runWithAuth(
      pushing,
      `${i18n.global.t("syncUi.pushing")} ${opts.remote}/${opts.branch}`,
      "Push failed",
      run,
      url,
      request,
    );
  }

  return {
    lastUpdate,
    pushing,
    updating,
    pulling,
    pull,
    updateProject,
    previewPush,
    push,
    afterSync,
  };
});
