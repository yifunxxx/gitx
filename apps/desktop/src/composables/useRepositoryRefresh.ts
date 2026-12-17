import { onMounted, onUnmounted, watch } from "vue";
import { getBackend } from "@/lib/backend";
import { isTauri } from "@/lib/utils";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useChangesStore } from "@/stores/changesStore";
import { useBranchesStore } from "@/stores/branchesStore";
import { useLogStore } from "@/stores/logStore";
import { useDiffStore } from "@/stores/diffStore";
import { useRewriteStore } from "@/stores/rewriteStore";
import { useConflictsStore } from "@/stores/conflictsStore";
import { useWorktreesStore } from "@/stores/worktreesStore";
import { useStashShelfStore } from "@/stores/stashShelfStore";
import { useJobsStore } from "@/stores/jobsStore";
import { useConsoleStore } from "@/stores/consoleStore";
import { useSyncStore } from "@/stores/syncStore";
import { formatErrorMessage } from "@/lib/errors";

type ChangeKind = "worktree" | "index" | "refs" | "opState" | "ignore" | "metadata";
type ChangedEvent = {
  repoId: string;
  kinds: ChangeKind[];
  watchGeneration?: number;
  degraded?: boolean;
};
const allKinds: ChangeKind[] = ["worktree", "index", "refs", "opState", "ignore", "metadata"];
// Monotonic across component remounts; timestamps also survive module reloads.
let lastRegistration = Date.now();

/** One refresh at a time. Bursts are coalesced and events received during a
 * refresh cause one subsequent pass, with no overlapping polling requests. */
export function useRepositoryRefresh(refreshFiles?: () => Promise<void>) {
  const ws = useWorkspaceStore();
  const changes = useChangesStore();
  const branches = useBranchesStore();
  const log = useLogStore();
  const diffs = useDiffStore();
  const rewrite = useRewriteStore();
  const conflicts = useConflictsStore();
  const worktrees = useWorktreesStore();
  const stash = useStashShelfStore();
  const jobs = useJobsStore();
  const sync = useSyncStore();
  const console = useConsoleStore();
  const pending = new Set<ChangeKind>();
  let disposed = false;
  let ready = false;
  let running: number | null = null;
  let fallback = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let poll: ReturnType<typeof setInterval> | undefined;
  let unlisten: (() => void) | undefined;
  let generation = 0;
  let nativeGeneration: number | undefined;
  let logPending = false;
  let configureChain = Promise.resolve();
  let folderRefresh: { path: string; navigation: number; appliedOpen: number | null } | undefined;

  function refreshNonRepositoryFiles() {
    const path = ws.folderPath;
    const navigation = ws.navigationToken();
    const appliedOpen = ws.appliedOpenToken();
    if (
      disposed ||
      ws.isRepo ||
      !path ||
      !refreshFiles ||
      (folderRefresh?.path === path &&
        folderRefresh.navigation === navigation &&
        folderRefresh.appliedOpen === appliedOpen) ||
      document.visibilityState === "hidden"
    )
      return;
    // A slow read belongs to its published folder, not every subsequent open.
    // Reopening the same path also creates a new File tree/cache generation.
    const request = { path, navigation, appliedOpen };
    folderRefresh = request;
    const current = () =>
      !disposed &&
      !ws.isRepo &&
      path === ws.folderPath &&
      navigation === ws.navigationToken() &&
      appliedOpen === ws.appliedOpenToken();
    void Promise.resolve()
      .then(() => (current() ? refreshFiles() : undefined))
      .catch((error) => {
        if (current()) console.append("stderr", formatErrorMessage(error));
      })
      .finally(() => {
        if (folderRefresh === request) folderRefresh = undefined;
      });
  }

  function schedule(kinds: ChangeKind[]) {
    if (disposed || !ws.isRepo || !ws.repoPath) return;
    for (const kind of kinds) pending.add(kind);
    if (running === null && !timer && document.visibilityState !== "hidden")
      timer = setTimeout(() => void flush(), 200);
  }

  async function flush() {
    timer = undefined;
    if (
      disposed ||
      (!pending.size && !logPending) ||
      !ws.isRepo ||
      document.visibilityState === "hidden"
    )
      return;
    // Wait for gitx writes to finish, then publish their final state.
    // Sync updates also stash/pull/restore — defer Log so stash WIP never flashes.
    if (jobs.count || rewrite.busy || sync.updating || sync.pulling || sync.pushing) {
      timer = setTimeout(() => void flush(), 300);
      return;
    }
    const kinds = new Set(pending);
    pending.clear();
    const version = generation;
    const path = ws.repoPath;
    const repoId = ws.repoId;
    const navigation = ws.navigationToken();
    const current = () =>
      !disposed &&
      version === generation &&
      path === ws.repoPath &&
      repoId === ws.repoId &&
      navigation === ws.navigationToken();
    running = version;
    const tasks: Promise<unknown>[] = [];
    const run = (task: () => unknown) =>
      tasks.push(Promise.resolve().then(() => (current() ? task() : undefined)));
    if (kinds.size) run(() => changes.refresh(true));
    if (refreshFiles && (kinds.has("worktree") || kinds.has("ignore"))) run(refreshFiles);
    if (kinds.has("refs")) {
      run(() => branches.refresh());
      run(() => worktrees.refresh());
      run(() => stash.refresh());
      logPending = true;
    } else if (kinds.has("metadata")) {
      run(() => stash.refresh());
    }
    if (logPending && !log.loading && !log.locating && !log.loadingMore && !log.loadingPrevious) {
      logPending = false;
      run(() => {
        if (log.loading || log.locating || log.loadingMore || log.loadingPrevious)
          logPending = true;
        else return log.load(true, true);
      });
    }
    if (kinds.has("opState") || kinds.has("index") || kinds.has("refs")) {
      run(() => rewrite.refreshOpState());
      run(() => conflicts.refresh());
    }
    // Gitx metadata changes affect Changes/Shelf, not the compared file contents.
    // Other kinds still refresh, including .gitignore edits and mixed bursts.
    if ([...kinds].some((kind) => kind !== "metadata")) {
      run(() => diffs.refreshLiveTabs());
    }
    const results = await Promise.allSettled(tasks);
    if (current()) {
      const error = results.find((result) => result.status === "rejected");
      if (error?.status === "rejected") console.append("stderr", formatErrorMessage(error.reason));
    }
    if (running === version) running = null;
    if (current() && (pending.size || logPending)) schedule([]);
  }

  function configure() {
    const version = ++generation;
    pending.clear();
    logPending = false;
    running = null;
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (disposed) return;
    if (!ready) {
      if (fallback) schedule(allKinds);
      return;
    }
    const roots = ws.isRepo ? ws.roots.map((root) => ({ ...root })) : [];
    const registration = (lastRegistration = Math.max(lastRegistration + 1, Date.now()));
    nativeGeneration = registration;
    // Serialize registration so a slower old workspace cannot win the race.
    configureChain = configureChain.then(async () => {
      if (disposed || version !== generation) return;
      try {
        // A runtime failure event can arrive before this IPC acknowledgement.
        // Only starting a new registration may clear the previous fallback.
        fallback = false;
        await getBackend().workspaceWatch(roots, registration);
      } catch (error) {
        if (version === generation && !disposed) {
          fallback = true;
          console.append("stderr", `${formatErrorMessage(error)}; using periodic refresh`);
        }
      }
      // Also covers changes that happened while registering the native watch.
      if (!disposed && version === generation) schedule(allKinds);
    });
  }

  function onFocus() {
    if (document.visibilityState !== "hidden") schedule(allKinds);
    refreshNonRepositoryFiles();
  }

  watch(
    () => [ws.repoPath, ws.repoId, ws.isRepo, ws.roots, ws.navigationToken()] as const,
    configure,
    { flush: "sync" },
  );
  onMounted(async () => {
    if (!isTauri()) return;
    try {
      const { listen } = await import("@tauri-apps/api/event");
      if (disposed) return;
      const cleanup = await listen<ChangedEvent>("repo://changed", ({ payload }) => {
        if (payload.watchGeneration !== undefined && payload.watchGeneration !== nativeGeneration)
          return;
        if (payload.degraded) fallback = true;
        if (payload.repoId !== ws.repoId) return;
        // Identical porcelain status can hide new contents in an already modified file.
        if (payload.kinds.some((kind) => kind === "worktree" || kind === "index" || kind === "refs"))
          changes.noteRepositoryContentChange();
        schedule(payload.kinds);
      });
      if (disposed) {
        cleanup();
        return;
      }
      unlisten = cleanup;
      ready = true;
      configure();
    } catch (error) {
      if (disposed) return;
      fallback = true;
      console.append("stderr", formatErrorMessage(error));
      schedule(allKinds);
    }
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    poll = setInterval(() => {
      if (fallback && document.visibilityState !== "hidden") schedule(allKinds);
      // Non-Git folders have no repository watch. Reuse the existing bounded
      // fallback cadence; the tree only rereads directories already opened.
      refreshNonRepositoryFiles();
    }, 5000);
  });
  onUnmounted(() => {
    disposed = true;
    ++generation;
    pending.clear();
    if (timer) clearTimeout(timer);
    if (poll) clearInterval(poll);
    unlisten?.();
    window.removeEventListener("focus", onFocus);
    document.removeEventListener("visibilitychange", onFocus);
    if (nativeGeneration !== undefined) {
      // Backend releases only this registration or an older one, never a newer mount.
      void getBackend()
        .workspaceUnwatch(nativeGeneration)
        .catch(() => {});
    }
  });
}
