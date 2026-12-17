import { defineStore } from "pinia";
import { computed, reactive, ref, watch } from "vue";
import { getBackend, type AmendCandidate, type ChangelistCommitFile, type CommitOptions, type CommitResult } from "@/lib/backend";
import { useWorkspaceStore } from "./workspaceStore";
import { useChangesStore } from "./changesStore";
import { toast } from "@/composables/useToast";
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
  const commitAllWhenNothingStaged = ref(false);
  const amendLoading = ref(false);
  const amendError = ref("");
  const workspace = useWorkspaceStore();
  const changes = useChangesStore();
  const pendingPaths = reactive(new Set<string>());
  const committing = computed(() => !!workspace.repoPath && pendingPaths.has(workspace.repoPath));
  const drafts = new Map<string, string>();
  const storageWarnings = new Set<string>();
  let draftPath: string | null = null;
  let draftBeforeAmend = "";
  let displayingMessage = false;
  let messageRevision = 0;
  let selectionRevision = 0;
  let amendRequest = 0;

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
    if (drafts.has(path)) return drafts.get(path)!;
    try {
      return localStorage.getItem(`gitx.commitDraft.${path}`) ?? "";
    } catch {
      storageWarning(path);
      return "";
    }
  }

  function saveDraft(path: string, value: string) {
    drafts.set(path, value);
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

  function resetSession() {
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
      toast({ title: i18n.global.t("changelist.resolveBeforeCommit"), tone: "error" });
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
    if (
      !changes.stagingMode &&
      !paths &&
      changes.changelists?.assignments.some((item) => item.hunkRanges?.length)
    ) {
      toast({ title: i18n.global.t("changelist.selectBeforeCommit") });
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
    pendingPaths.add(source.path);
    try {
      const result = await timedAsync(checksOnly ? "Git commit checks IPC" : "Git commit IPC", () => getBackend().commitCreate({
        repoId: source.repoId,
        path: source.path,
        message: submittedMessage,
        amend: wasAmend,
        noVerify: !runHooks.value,
        ...(hasOptions ? { options } : {}),
        ...(selections ? { changelistFiles: selections } : { paths }),
      }));
      if (!source.current()) return result;
      if (checksOnly) {
        toast({ title: i18n.global.t("commit.checksPassed"), tone: "success" });
        return;
      }
      messageHistory.value = recordCommitMessage(source.path, messageHistory.value, submittedMessage);
      notifyCommitted(result);
      author.value = "";
      authorDate.value = "";
      if (revision === messageRevision) {
        const nextDraft = wasAmend ? ordinaryDraft : "";
        showMessage(nextDraft);
        saveDraft(source.path, nextDraft);
      }
      amend.value = false;
      earlierAmend.value = null;
      ++amendRequest;
      if (selection === selectionRevision) changes.setChecked([]);
      await refreshAfterCommit(source);
      return result;
    } catch (e) {
      if (!source.current()) throw e;
      const err = e as { code?: string; message?: string; gitStderr?: string };
      if (checksOnly) {
        toast({ title: i18n.global.t("commit.checksFailed"), description: formatErrorMessage(e), persistent: true, tone: "error" });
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
    commitAllWhenNothingStaged,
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
