import { defineStore } from "pinia";
import { computed, reactive, ref, shallowRef, triggerRef, watch } from "vue";
import { getBackend } from "@/lib/backend";
import type { MultiRootOpResult, RefEntry, RefsList, RemoteInfo } from "@/lib/backend";
import { useWorkspaceStore } from "./workspaceStore";
import { useSettingsStore } from "./settingsStore";
import { toast } from "@/composables/useToast";
import { beginOperationNotice } from "@/lib/operationNotice";
import { isAuthError } from "@/lib/auth";
import { formatErrorMessage } from "@/lib/errors";
import { handleAuthFailure } from "@/composables/useCredentials";
import { i18n } from "@/i18n";
import { useJobsStore } from "./jobsStore";
import { useChangesStore } from "./changesStore";
import { useLogStore } from "./logStore";
import { sameRefsList, sameRemotes } from "./branchSnapshots";

export const useBranchesStore = defineStore("branches", () => {
  // Shallow: thousands of refs must not be deep-proxied on every refresh.
  const refs = shallowRef<RefsList | null>(null);
  const remotes = shallowRef<RemoteInfo[]>([]);
  const loading = ref(false);
  const error = ref<string | null>(null);
  const popupOpen = ref(false);
  const search = ref("");
  const hasUnfetched = ref(false);
  const lastFetchAt = ref<number | null>(null);
  const checkingOut = ref(false);
  const checkoutTargetName = ref<string | null>(null);
  const selectedFullName = ref<string | null>(null);

  const workspace = () => useWorkspaceStore();
  const settings = () => useSettingsStore();
  const activeFetches = reactive(new Set<string>());
  const fetchRepository = computed(() => workspace().activeRoot?.commonDir ?? workspace().repoPath);
  const fetching = computed(() => fetchRepository.value !== null && activeFetches.has(fetchRepository.value));
  let refreshGeneration = 0;
  let publishedRefresh = -1;
  const hasFreshRefs = () => publishedRefresh === refreshGeneration;
  let repositoryGeneration = 0;
  let incomingGeneration = 0;
  let favoriteWrites = 0;
  watch(
    () => workspace().repoPath,
    () => {
      ++refreshGeneration;
      ++repositoryGeneration;
      ++incomingGeneration;
      favoriteWrites = 0;
      refs.value = null;
      remotes.value = [];
      selectedFullName.value = null;
      search.value = "";
      popupOpen.value = false;
      error.value = null;
      loading.value = false;
      hasUnfetched.value = false;
      lastFetchAt.value = null;
    },
    { flush: "sync" },
  );

  const filteredLocal = computed(() => filterRefs(refs.value?.local ?? [], search.value));
  const filteredRemote = computed(() => filterRefs(refs.value?.remote ?? [], search.value));
  const filteredTags = computed(() => filterRefs(refs.value?.tags ?? [], search.value));

  async function refresh(stillCurrent: () => boolean = () => true) {
    if (favoriteWrites) return false;
    const generation = ++refreshGeneration;
    const ws = workspace();
    const path = ws.repoPath;
    const navigation = ws.navigationToken();
    const current = () => stillCurrent() && generation === refreshGeneration && ws.repoPath === path && ws.navigationToken() === navigation;
    if (!ws.repoPath || !ws.isRepo) {
      refs.value = null;
      remotes.value = [];
      return false;
    }
    loading.value = true;
    error.value = null;
    try {
      const backend = getBackend();
      const [list, remoteList] = await Promise.all([
        backend.refsList({
          repoId: ws.repoId!,
          path: ws.repoPath,
          gitDir: ws.gitDir,
        }),
        backend.remoteList({ path: ws.repoPath }),
      ]);
      if (!current()) return false;
      if (!sameRefsList(refs.value, list)) refs.value = list;
      if (!sameRemotes(remotes.value, remoteList)) remotes.value = remoteList;
      publishedRefresh = generation;
      return true;
    } catch (e) {
      if (current()) error.value = formatErrorMessage(e);
      return false;
    } finally {
      if (generation === refreshGeneration) loading.value = false;
    }
  }

  async function toggleFavorite(entry: RefEntry) {
    const ws = workspace();
    if (!ws.repoPath || !refs.value) return;
    const path = ws.repoPath;
    const generation = repositoryGeneration;
    const navigation = ws.navigationToken();
    const isCurrent = () =>
      generation === repositoryGeneration &&
      ws.repoPath === path &&
      ws.navigationToken() === navigation;
    const fullName = entry.fullName;
    const current = [...refs.value.local, ...refs.value.remote, ...refs.value.tags].find(
      (ref) => ref.fullName === fullName,
    );
    if (!current) return;
    // Give immediate feedback, but let the backend toggle the persisted value
    // so overlapping clicks never replace the entire list with a stale copy.
    current.isFavorite = !current.isFavorite;
    triggerRef(refs);
    ++favoriteWrites;
    ++refreshGeneration;
    loading.value = false;
    try {
      await getBackend().favoritesToggle({ path, fullName });
    } catch (error) {
      if (isCurrent()) {
        current.isFavorite = !current.isFavorite;
        triggerRef(refs);
        toast({
          title: i18n.global.t("branches.favoriteFailed"),
          description: formatErrorMessage(error),
          persistent: true,
        });
      }
    } finally {
      if (generation === repositoryGeneration) {
        --favoriteWrites;
        if (!favoriteWrites && isCurrent()) await refresh();
      }
    }
  }

  function checkout(entry: RefEntry): Promise<boolean> {
    const mode =
      entry.kind === "remoteBranch" ? "remote" : entry.kind === "tag" ? "revision" : "local";
    return checkoutTarget(entry.kind === "tag" ? entry.fullName : entry.name, mode);
  }

  function checkoutRevision(revision: string): Promise<boolean> {
    return checkoutTarget(revision, "revision");
  }

  async function checkoutTarget(checkoutTarget: string, mode: "remote" | "revision" | "local"): Promise<boolean> {
    const ws = workspace();
    const path = ws.repoPath;
    if (!path || checkingOut.value) return false;
    const navigation = ws.navigationToken();
    const current = () => ws.repoPath === path && ws.navigationToken() === navigation;
    const allRoots =
      settings().settings?.git?.executeBranchOpsOnAllRoots !== false &&
      ws.multiRoot &&
      ws.roots.length > 1;
    const refreshCurrent = async () => {
      try {
        if (!current()) return;
        await refresh();
        if (!current()) return;
        if (error.value) throw new Error(error.value);
        await useChangesStore().refresh();
        if (!current()) return;
        await useLogStore().load(true);
      } catch (reason) {
        if (current())
          toast({
            title: i18n.global.t("branches.refreshFailed"),
            description: formatErrorMessage(reason),
            persistent: true,
          });
      }
    };
    const describe = (result: MultiRootOpResult) =>
      result.steps
        .flatMap((step) => [
          ...(step.error ? [`${step.path}: ${step.error}`] : []),
          ...(step.rollbackError
            ? [`${step.path}: ${i18n.global.t("branches.rollbackFailed")} — ${step.rollbackError}`]
            : []),
        ])
        .join("\n");
    const reportFailure = (result: MultiRootOpResult, recoveryError?: unknown) => {
      if (!current()) return;
      toast({
        title: i18n.global.t("branches.multiRootFailed"),
        description: [
          describe(result),
          ...(recoveryError ? [formatErrorMessage(recoveryError)] : []),
          i18n.global.t(
            result.rolledBack ? "branches.rootsRestored" : "branches.rollbackIncomplete",
          ),
        ].join("\n\n"),
        persistent: true,
        action: result.rolledBack
          ? undefined
          : {
              label: i18n.global.t("branches.retryRollback"),
              disabled: () => !current() || checkingOut.value,
              onClick: () => {
                if (!current() || checkingOut.value) return false;
                checkingOut.value = true;
                checkoutTargetName.value = checkoutTarget;
                const jobs = useJobsStore();
                const recoveryJob = jobs.begin(i18n.global.t("operations.rollbackCheckout"), path);
                void (async () => {
                  try {
                    const recovery = await getBackend().multiRootRollback({ steps: result.steps });
                    if (!current()) return;
                    if (recovery.ok && recovery.rolledBack)
                      toast({ title: i18n.global.t("branches.rootsRestored") });
                    else reportFailure(recovery);
                  } catch (reason) {
                    reportFailure(result, reason);
                  } finally {
                    try {
                      await refreshCurrent();
                    } finally {
                      checkingOut.value = false;
                      checkoutTargetName.value = null;
                      jobs.finished(recoveryJob);
                    }
                  }
                })().catch((reason) => {
                  checkingOut.value = false;
                  if (current())
                    toast({
                      title: i18n.global.t("branches.rollbackFailed"),
                      description: formatErrorMessage(reason),
                      persistent: true,
                    });
                });
              },
            },
      });
    };
    checkingOut.value = true;
    checkoutTargetName.value = checkoutTarget;
    const jobs = useJobsStore();
    const checkoutJob = jobs.begin(`${i18n.global.t("operations.checkout")} · ${checkoutTarget}`, path);
    try {
      if (allRoots) {
        const result = await getBackend().multiRootCheckout({
          roots: ws.roots.map((root) => root.worktreeRoot),
          target: checkoutTarget,
          mode,
          rollbackOnFail: true,
        });
        if (!current()) return false;
        if (!result.ok) {
          reportFailure(result);
          return false;
        }
        if (result.steps.some((step) => step.skipped)) {
          toast({
            title: i18n.global.t("branches.multiRootSkipped"),
            description: describe(result),
            persistent: true,
          });
          if (result.steps.every((step) => step.skipped)) return false;
        }
      } else {
        await getBackend().branchCheckout({ path, target: checkoutTarget, mode });
      }
    } catch (reason) {
      if (current())
        toast({
          title: i18n.global.t("branches.checkoutFailed"),
          description: formatErrorMessage(reason),
          persistent: true,
        });
      return false;
    } finally {
      try {
        await refreshCurrent();
      } finally {
        checkingOut.value = false;
        checkoutTargetName.value = null;
        jobs.finished(checkoutJob);
      }
    }
    return current();
  }

  function captureMutation() {
    const ws = workspace();
    const path = ws.repoPath;
    const repoId = ws.repoId;
    const navigation = ws.navigationToken();
    if (!path || !ws.isRepo) return null;
    return {
      path,
      gitDir: ws.gitDir,
      async refresh() {
        if (ws.repoPath === path && ws.repoId === repoId && ws.navigationToken() === navigation)
          await refresh();
      },
    };
  }

  async function createBranch(name: string, startPoint?: string, checkout = true, force = false) {
    const source = captureMutation();
    if (!source) return;
    await getBackend().branchCreate({
      path: source.path,
      name,
      startPoint: startPoint ?? null,
      checkout,
      force,
    });
    await source.refresh();
  }

  async function renameBranch(oldName: string, newName: string, unsetUpstream: boolean) {
    const source = captureMutation();
    if (!source) return;
    await getBackend().branchRename({
      path: source.path,
      oldName,
      newName,
      unsetUpstream,
      force: false,
      gitDir: source.gitDir,
    });
    await source.refresh();
  }

  async function deleteBranch(name: string, force: boolean) {
    const source = captureMutation();
    if (!source) return;
    const res = await getBackend().branchDelete({ path: source.path, name, force });
    await source.refresh();
    return res.sha;
  }

  async function restoreBranch(name: string, sha: string) {
    const source = captureMutation();
    if (!source) return;
    await getBackend().branchRestore({ path: source.path, name, sha });
    await source.refresh();
  }

  async function updateBranch(local: string, remoteRef: string) {
    const source = captureMutation();
    if (!source) return;
    await getBackend().branchUpdate({ path: source.path, local, remoteRef });
    await source.refresh();
  }

  async function fetch(remote?: string, options: { background?: boolean; current?: () => boolean } = {}) {
    const ws = workspace();
    const repository = fetchRepository.value;
    if (!ws.repoPath || !repository) {
      toast({ title: "Fetch failed", description: "No repository open" });
      return null;
    }
    const path = ws.repoPath;
    const request = repositoryGeneration;
    const navigation = ws.navigationToken();
    const current = () => request === repositoryGeneration && ws.repoPath === path &&
      ws.navigationToken() === navigation && (options.current?.() ?? true);
    if (activeFetches.has(repository) || !current()) return null;
    const url = (remote ? remotes.value.find((r) => r.name === remote) : remotes.value[0])
      ?.fetchUrl;
    const jobs = useJobsStore();
    activeFetches.add(repository);
    // Background fetch owns a cancellable native job, avoiding duplicate rows.
    const jobTitle = remote
      ? `${i18n.global.t("branches.fetching")} ${remote}`
      : String(i18n.global.t("branches.fetching"));
    const jobId = options.background ? null : jobs.begin(jobTitle, path);
    const clearNotice = options.background ? () => {} : beginOperationNotice(jobTitle);
    const run = async () => {
      if (!current()) return null;
      const summary = await getBackend().fetchRun({
        path,
        remote: remote ?? null,
        prune: true,
        background: options.background ?? false,
      });
      if (!current()) return null;
      lastFetchAt.value = Date.now();
      hasUnfetched.value = false;
      await refresh(current);
      return current() ? summary : null;
    };
    try {
      return await run();
    } catch (e) {
      if (!current() || options.background) throw e;
      const retryOk = await handleAuthFailure(e, {
        title: String(i18n.global.t("auth.title")),
        url,
      });
      if (!current()) throw e;
      if (retryOk) {
        try {
          return await run();
        } catch (e2) {
          if (!current()) throw e2;
          toast({
            title: "Fetch failed",
            description: formatErrorMessage(e2),
            persistent: true,
          });
          throw e2;
        }
      }
      toast({
        title: "Fetch failed",
        description: formatErrorMessage(e),
        persistent: true,
        action: isAuthError(e)
          ? {
              label: String(i18n.global.t("auth.enterCredentials")),
              onClick: () => {
                if (!current()) return;
                void handleAuthFailure(e, {
                  title: String(i18n.global.t("auth.title")),
                  url,
                })
                  .then(async (ok) => {
                    if (ok && current()) await fetch(remote);
                  })
                  .catch(() => {
                    /* fetch reports its own error */
                  });
              },
            }
          : undefined,
      });
      throw e;
    } finally {
      activeFetches.delete(repository);
      if (jobId) jobs.finished(jobId);
      clearNotice();
    }
  }

  async function checkIncoming() {
    const request = ++incomingGeneration;
    const ws = workspace();
    const policy = settings().settings?.git?.checkIncoming ?? "auto";
    const path = ws.repoPath;
    if (policy === "never" || !path || !remotes.value.length) {
      hasUnfetched.value = false;
      return;
    }
    try {
      const remote = remotes.value[0]?.name ?? "origin";
      const res = await getBackend().lsRemoteCheck({ path, remote });
      if (request === incomingGeneration) hasUnfetched.value = res.hasUnfetched;
    } catch {
      /* silent for auto */
    }
  }

  function openPopup() {
    popupOpen.value = true;
    void refresh();
  }

  function closePopup() {
    popupOpen.value = false;
    search.value = "";
  }

  return {
    refs,
    remotes,
    loading,
    error,
    popupOpen,
    search,
    hasUnfetched,
    lastFetchAt,
    fetching,
    checkingOut,
    checkoutTargetName,
    selectedFullName,
    filteredLocal,
    filteredRemote,
    filteredTags,
    refresh,
    hasFreshRefs,
    toggleFavorite,
    checkout,
    checkoutRevision,
    createBranch,
    renameBranch,
    deleteBranch,
    restoreBranch,
    updateBranch,
    fetch,
    checkIncoming,
    openPopup,
    closePopup,
  };
});

function filterRefs(list: RefEntry[], q: string): RefEntry[] {
  const query = q.trim().toLowerCase();
  if (!query) return list;
  return list.filter(
    (r) =>
      r.name.toLowerCase().includes(query) ||
      r.fullName.toLowerCase().includes(query) ||
      (r.subject?.toLowerCase().includes(query) ?? false),
  );
}
