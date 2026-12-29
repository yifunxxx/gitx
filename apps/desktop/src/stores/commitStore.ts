import { defineStore } from "pinia";
import { computed, onScopeDispose, reactive, ref, watch } from "vue";
import { getBackend, type AmendCandidate, type ChangelistCommitFile, type CommitOptions, type CommitResult } from "@/lib/backend";
import { useWorkspaceStore } from "./workspaceStore";
import { useChangesStore } from "./changesStore";
import { dismissToast, toast } from "@/composables/useToast";
import { expireNotificationAction } from "@/composables/useNotifications";
import { useRewriteStore } from "./rewriteStore";
import { formatCommitError, formatErrorMessage } from "@/lib/errors";
import { useRepositoryAction } from "@/composables/useRepositoryAction";
import { useBranchesStore } from "./branchesStore";
import { useLogStore } from "./logStore";
import { i18n } from "@/i18n";
import { timedAsync } from "@/lib/longTaskLog";
import { commitNotice } from "@/features/commit/gitOperationNotices";
import { loadCommitMessageHistory, recordCommitMessage } from "@/features/commit/commitMessageHistory";

export const useCommitStore = defineStore("commit", () => {
  const message = ref("");
  const messageHistory = ref<string[]>([]);
  const amend = ref(false);
  const earlierAmend = ref<AmendCandidate | null>(null);
  const runHooks = ref(true);
  const author = ref("");
  const authorDate = ref("");
  const signOff = ref(false);
  const checkWhitespace = ref(false);
  const checking = ref(false);
  const checkResult = ref<(({ status: "passed" } | { status: "failed"; detail: string }) & { stale?: true }) | null>(null);
  let checkRevision = 0;
  function clearChecks() {
    ++checkRevision;
    checkResult.value = null;
  }
  const commitAllWhenNothingStaged = ref(false);
  const amendLoading = ref(false);
  const amendError = ref("");
  const workspace = useWorkspaceStore();
  const changes = useChangesStore();
  const pendingPaths = reactive(new Set<string>());
  const committing = computed(() => !!workspace.repoPath && pendingPaths.has(workspace.repoPath));
  const changelistBlock = computed(() => {
    if (changes.stagingMode || changes.checkedPaths.length) return null;
    if (changes.error) return "changelist.readFailed";
    if (!changes.changelists) return "changelist.reading";
    return changes.changelists.assignments.some((item) => item.hunkRanges?.length)
      ? "changelist.selectBeforeCommit" : null;
  });
  // A plain commit (including HEAD amend) with no checked paths uses the index.
  // Amending an older commit has its own selection and does not inherit the index.
  const stagedFallback = computed(() =>
    !changes.stagingMode &&
    !changes.checkedPaths.length &&
    !earlierAmend.value &&
    !changelistBlock.value &&
    !changes.conflicted?.length &&
    !!changes.staged?.length,
  );
  const drafts = new Map<string, string>();
  const storageWarnings = new Set<string>();
  let draftPath: string | null = null;
  let draftReadable = false;
  let draftBeforeAmend = "";
  let displayingMessage = false;
  let messageRevision = 0;
  let selectionRevision = 0;
  let amendRequest = 0;
  let recoveryToast: string | undefined;
  let recoveryGeneration = 0;
  let recoveryTimeout: ReturnType<typeof setTimeout> | undefined;

  function expireRecovery() {
    ++recoveryGeneration;
    clearTimeout(recoveryTimeout);
    if (recoveryToast) {
      expireNotificationAction(recoveryToast);
      dismissToast(recoveryToast);
    }
    recoveryToast = undefined;
  }

  function storageWarning(path: string) {
    if (storageWarnings.has(path)) return;
    storageWarnings.add(path);
    toast({
      title: i18n.global.t("commit.draftStorageFailed"),
      description: i18n.global.t("commit.draftStorageHint"),
      persistent: true,
    });
  }

  function readDraft(path: string) {
    try {
      const saved = localStorage.getItem(`gitx.commitDraft.${path}`);
      draftReadable = true;
      return drafts.get(path) ?? saved ?? "";
    } catch {
      draftReadable = false;
      storageWarning(path);
      return drafts.get(path) ?? "";
    }
  }

  function saveDraft(path: string, value: string) {
    drafts.set(path, value);
    // Keep edits in this session without overwriting a draft we couldn't read.
    // Opening the repository again retries the read.
    if (!draftReadable) return;
    try {
      if (value) localStorage.setItem(`gitx.commitDraft.${path}`, value);
      else localStorage.removeItem(`gitx.commitDraft.${path}`);
      drafts.delete(path);
    } catch {
      storageWarning(path);
    }
  }

  function showMessage(value: string) {
    displayingMessage = true;
    try {
      message.value = value;
    } finally {
      displayingMessage = false;
    }
  }

  watch(
    message,
    (value) => {
      ++messageRevision;
      if (!displayingMessage && draftPath) saveDraft(draftPath, value);
    },
    { flush: "sync" },
  );
  watch(
    () => [changes.stagingMode, ...changes.checkedPaths, changes.checkedSelections],
    () => {
      ++selectionRevision;
    },
    { flush: "sync" },
  );

  watch(
    () => [
      changes.snapshot?.files, changes.repositoryContentRevision, changes.changelists,
      changes.stagingMode, ...changes.checkedPaths, changes.checkedSelections,
      amend.value, earlierAmend.value, checkWhitespace.value, commitAllWhenNothingStaged.value,
      workspace.branch?.head, workspace.branch?.detached,
    ],
    () => {
      ++checkRevision;
      if (checkResult.value && !checkResult.value.stale)
        checkResult.value = { ...checkResult.value, stale: true };
    },
    { flush: "sync" },
  );

  function resetSession() {
    expireRecovery();
    clearChecks();
    checking.value = false;
    ++amendRequest;
    earlierAmend.value = null;
    amend.value = false;
    amendLoading.value = false;
    amendError.value = "";
    author.value = "";
    authorDate.value = "";
    signOff.value = false;
    draftBeforeAmend = "";
    draftPath = workspace.isRepo ? workspace.repoPath : null;
    messageHistory.value = loadCommitMessageHistory(draftPath);
    showMessage(draftPath ? readDraft(draftPath) : "");
  }
  const captureOperation = useRepositoryAction(resetSession);
  resetSession();
  onScopeDispose(expireRecovery);
  watch([() => workspace.branch?.head, () => workspace.branch?.detached], expireRecovery, { flush: "sync" });

  function notifyCommitted(result: CommitResult) {
    toast(commitNotice(result));
  }

  function refreshAfterCommit(source: ReturnType<typeof captureOperation>) {
    // Keep the Changes/index refresh in the write lock. Log and refs are
    // presentations: their own request generations reject stale reads.
    const refresh = (label: string, read: () => Promise<unknown>) =>
      Promise.resolve().then(() => source.current() ? timedAsync(label, read) : undefined);
    void Promise.allSettled([
      refresh("Commit refs refresh", () => useBranchesStore().refresh()),
      refresh("Commit log refresh", () => useLogStore().load(true, true)),
    ]);
    return Promise.allSettled([
      refresh("Commit status refresh", () => changes.refresh(true)),
      refresh("Commit operation state refresh", () => useRewriteStore().refreshOpState()),
    ]);
  }

  // Dialog submissions own their message and file selection. They share the
  // repository lock and refresh flow without replacing the panel's draft.
  async function commitFiles(
    paths: string[],
    text: string,
    hooks = true,
    selections?: ChangelistCommitFile[],
  ) {
    if (committing.value || useRewriteStore().busy || !paths.length || !text.trim()) return;
    const source = captureOperation();
    if (!source.current() || !source.path || !source.repoId) return;
    pendingPaths.add(source.path);
    try {
      const result = await timedAsync("Git commit IPC", () => getBackend().commitCreate({
        repoId: source.repoId,
        path: source.path,
        message: text,
        amend: false,
        noVerify: !hooks,
        ...(selections
          ? { changelistFiles: selections.map((file) => ({ ...file, listIds: [...file.listIds] })) }
          : { paths: [...new Set(paths)] }),
      }));
      if (source.current()) {
        messageHistory.value = recordCommitMessage(source.path, messageHistory.value, text);
        notifyCommitted(result);
        await refreshAfterCommit(source);
      }
      return result;
    } finally {
      pendingPaths.delete(source.path);
    }
  }

  async function setAmend(value: boolean) {
    if (committing.value || useRewriteStore().busy) return;
    if (value === amend.value && !earlierAmend.value && (!value || !amendError.value)) return;
    const source = captureOperation();
    if (!source.current() || !source.path) return;
    expireRecovery();
    const request = ++amendRequest;
    earlierAmend.value = null;
    if (!value) {
      amend.value = false;
      amendLoading.value = false;
      amendError.value = "";
      showMessage(draftBeforeAmend);
      saveDraft(source.path, draftBeforeAmend);
      return;
    }
    if (!amend.value) draftBeforeAmend = message.value;
    amend.value = true;
    amendLoading.value = true;
    amendError.value = "";
    const revision = messageRevision;
    const current = () => source.current() && request === amendRequest;
    try {
      const headMessage = await getBackend().commitHeadMessage({ path: source.path });
      if (current() && revision === messageRevision) showMessage(headMessage);
    } catch (error) {
      if (current()) amendError.value = formatErrorMessage(error);
    } finally {
      if (current()) amendLoading.value = false;
    }
  }

  function selectEarlierAmend(candidate: AmendCandidate) {
    if (committing.value || useRewriteStore().busy || !captureOperation().current()) return;
    expireRecovery();
    ++amendRequest;
    if (!amend.value) draftBeforeAmend = message.value;
    amend.value = true;
    amendLoading.value = false;
    amendError.value = "";
    earlierAmend.value = candidate;
    showMessage(candidate.message);
  }

  async function submitCommit(checksOnly: boolean) {
    if (committing.value || amendLoading.value || amendError.value || useRewriteStore().busy)
      return;
    const source = captureOperation();
    if (!source.current() || !source.path || !source.repoId) {
      toast({ title: "No repository", description: "Open a git repository first" });
      return;
    }
    if (!checksOnly && !message.value.trim()) {
      toast({ title: "Empty message", description: "Enter a commit message" });
      return;
    }
    if (changes.conflicted?.length) {
      const detail = i18n.global.t("changelist.resolveBeforeCommit");
      if (checksOnly) checkResult.value = { status: "failed", detail };
      else toast({ title: detail, tone: "error" });
      return;
    }
    const submittedMessage = message.value;
    const revision = messageRevision;
    const selection = selectionRevision;
    const wasAmend = amend.value;
    const ordinaryDraft = draftBeforeAmend;
    const paths =
      !changes.stagingMode && changes.checkedPaths.length ? [...changes.checkedPaths] : null;
    const selections = paths ? changes.checkedCommitSelection() : null;
    if (changelistBlock.value) {
      // The panel already explains the block. No check has run yet.
      if (checksOnly) clearChecks();
      else toast({ title: i18n.global.t(changelistBlock.value) });
      return;
    }
    const date = authorDate.value ? new Date(authorDate.value) : null;
    if (!checksOnly && date && Number.isNaN(date.valueOf())) {
      toast({ title: i18n.global.t("commit.invalidAuthorDate"), tone: "error" });
      return;
    }
    const all = changes.stagingMode && commitAllWhenNothingStaged.value && (!earlierAmend.value || !changes.staged?.length)
      ? { commitAllWhenNothingStaged: true } : {};
    const target = wasAmend && earlierAmend.value
      ? { amendTarget: { ...earlierAmend.value.target, useStaged: changes.stagingMode && !all.commitAllWhenNothingStaged } } : {};
    const options: CommitOptions = checksOnly
      ? { checksOnly: true, ...all, ...target }
      : {
          ...all,
          ...target,
          ...(author.value.trim() ? { author: author.value.trim() } : {}),
          ...(date ? { authorDate: date.toISOString() } : {}),
          ...(signOff.value ? { signOff: true } : {}),
          ...(checkWhitespace.value ? { checkWhitespace: true } : {}),
        };
    const hasOptions = Object.keys(options).length > 0;
    const path = source.path;
    const submittedAuthor = author.value;
    const submittedDate = authorDate.value;
    const request = amendRequest;
    async function finish(result: CommitResult) {
      if (!source.current() || !path) return;
      messageHistory.value = recordCommitMessage(path, messageHistory.value, submittedMessage);
      notifyCommitted(result);
      if (author.value === submittedAuthor) author.value = "";
      if (authorDate.value === submittedDate) authorDate.value = "";
      if (revision === messageRevision) {
        const nextDraft = wasAmend ? ordinaryDraft : "";
        showMessage(nextDraft);
        saveDraft(path, nextDraft);
      }
      amend.value = false;
      earlierAmend.value = null;
      ++amendRequest;
      if (selection === selectionRevision) changes.setChecked([]);
      await refreshAfterCommit(source);
    }
    clearChecks();
    const checkedRevision = checkRevision;
    if (checksOnly) checking.value = true;
    else expireRecovery();
    pendingPaths.add(source.path);
    try {
      const result = await timedAsync(checksOnly ? "Git commit checks IPC" : "Git commit IPC", () => getBackend().commitCreate({
        repoId: source.repoId,
        path: source.path,
        message: submittedMessage,
        amend: wasAmend,
        noVerify: !runHooks.value,
        ...(hasOptions ? { options } : {}),
        ...(selections ? { changelistFiles: selections } : { paths, stagingMode: changes.stagingMode }),
      }));
      if (!source.current()) return result;
      if (checksOnly) {
        if (checkedRevision === checkRevision) checkResult.value = { status: "passed" };
        return;
      }
      await finish(result);
      return result;
    } catch (e) {
      if (!source.current()) throw e;
      const err = e as { code?: string; message?: string; gitStderr?: string; args?: { preparedAmendToken?: unknown; commitCheck?: unknown } };
      const token = err.args?.preparedAmendToken;
      const expected = target.amendTarget?.expectedHead;
      const check = err.args?.commitCheck;
      if (check === "changelist" || check === "changelistRead") {
        const detail = i18n.global.t(check === "changelist" ? "changelist.changedBeforeCommit" : "changelist.readFailed");
        if (checksOnly && checkedRevision === checkRevision) checkResult.value = { status: "failed", detail };
        toast({ title: detail, tone: "error" });
        // Reconcile the panel, but never retry the rejected write automatically.
        void changes.refresh(true);
      } else if (checksOnly || check === "whitespace") {
        if (checkedRevision === checkRevision) {
          checkResult.value = {
            status: "failed",
            detail: formatCommitError(e, i18n.global.t("commit.indexLocked")),
          };
        }
        if (!checksOnly) toast({ title: i18n.global.t("commit.checksFailed"), description: formatErrorMessage(e), tone: "error" });
      } else if (path && expected && typeof token === "string") {
        const generation = recoveryGeneration;
        const available = () => generation === recoveryGeneration && source.current() && request === amendRequest
          && !pendingPaths.has(path) && !useRewriteStore().busy;
        const keep = async () => {
          pendingPaths.add(path);
          try {
            const result = await getBackend().commitKeepPreparedAmend(path, token);
            await finish(result);
          } catch (error) {
            if (source.current()) toast({ title: i18n.global.t("commit.keepPreparedAmendFailed"), description: formatErrorMessage(error), tone: "error" });
          } finally {
            pendingPaths.delete(path);
          }
        };
        recoveryToast = toast({
          title: i18n.global.t("commit.amendConflict"),
          description: i18n.global.t("commit.amendConflictHint"),
          tone: "error",
          persistent: true,
          actionInNotifications: true,
          action: {
            label: i18n.global.t("commit.keepPreparedAmend"),
            disabled: () => !available(),
            onClick: () => {
              if (!available()) return false;
              expireRecovery();
              void keep();
            },
          },
        });
        recoveryTimeout = setTimeout(expireRecovery, 10 * 60 * 1000);
      } else if (err.code === "hookFailed") {
        toast({
          title: "Hook failed",
          description: err.gitStderr ?? err.message ?? "pre-commit hook failed",
        });
      } else if (err.code === "nothingToCommit") {
        toast({ title: "Nothing to commit" });
      } else {
        toast({
          title: "Commit failed",
          description: formatCommitError(e, i18n.global.t("commit.indexLocked")),
        });
      }
      throw e;
    } finally {
      if (checksOnly && source.current()) checking.value = false;
      pendingPaths.delete(source.path);
    }
  }

  return {
    message,
    messageHistory,
    amend,
    runHooks,
    author,
    authorDate,
    signOff,
    checkWhitespace,
    checking,
    checkResult,
    commitAllWhenNothingStaged,
    stagedFallback,
    changelistBlock,
    committing,
    amendLoading,
    amendError,
    setAmend,
    earlierAmend,
    selectEarlierAmend,
    commit: () => submitCommit(false),
    runChecks: () => submitCommit(true),
    commitFiles,
  };
});
