import { defineStore } from "pinia";
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import { getBackend } from "@/lib/backend";
import type {
  ChangedFile,
  CommitDetails,
  IndexStatus,
  LogCommit,
  LogFilters,
  LogOrder,
} from "@/lib/backend";
import { useWorkspaceStore } from "./workspaceStore";
import { formatErrorMessage } from "@/lib/errors";
import { writeClipboardText } from "@/lib/clipboard";
import { toast } from "@/composables/useToast";
import { i18n } from "@/i18n";
import { timedAsync } from "@/lib/longTaskLog";
import { sameWorkspacePath, workspacePathKey } from "@/lib/workspacePath";
import { useJobsStore } from "./jobsStore";
import { cancellableWait } from "@/lib/cancellableWait";

type SelectionOrder = readonly string[] | ((anchor: string, target: string) => string[]);

function sameCommitMetadata(left: LogCommit, right: LogCommit): boolean {
  if (
    left.sha !== right.sha ||
    left.shortSha !== right.shortSha ||
    left.subject !== right.subject ||
    left.author !== right.author ||
    left.authorEmail !== right.authorEmail ||
    left.authorTime !== right.authorTime ||
    left.parents.length !== right.parents.length
  )
    return false;
  // Parent order determines the first-parent navigation and graph edges.
  return left.parents.every((parent, index) => parent === right.parents[index]);
}

/** Compare Git metadata without serializing a potentially large loaded window. */
function sameCommitWindow(a: readonly LogCommit[], b: readonly LogCommit[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const left = a[i]!;
    const right = b[i]!;
    // The backend graph is a placeholder; LogView computes it from this metadata.
    if (!sameCommitMetadata(left, right) || left.refs.length !== right.refs.length) return false;
    for (let r = 0; r < left.refs.length; r++) {
      if (left.refs[r] !== right.refs[r]) return false;
    }
  }
  return true;
}

const emptyFilters = (): LogFilters => ({
  text: null,
  regex: false,
  matchCase: false,
  authors: [],
  since: null,
  until: null,
  paths: [],
  revisions: [],
  firstParent: false,
  noMerges: false,
  order: "date",
});

const copyFilters = (value: LogFilters): LogFilters => ({
  ...value,
  authors: [...(value.authors ?? [])],
  revisions: [...(value.revisions ?? [])],
  paths: [...(value.paths ?? [])],
});

// Filter payloads are small. Canonical values preserve a pending query when
// Apply republishes equal arrays, while in-place edits still invalidate it.
function filterKey(value: LogFilters) {
  return JSON.stringify([
    value.text ?? null,
    !!value.regex,
    !!value.matchCase,
    value.authors ?? [],
    value.since ?? null,
    value.until ?? null,
    value.paths ?? [],
    value.revisions ?? [],
    !!value.firstParent,
    !!value.noMerges,
    value.order ?? "date",
  ]);
}

export const useLogStore = defineStore("log", () => {
  // Huge arrays must stay shallow — deep `ref` proxies every commit on replace/append.
  const commits = shallowRef<LogCommit[]>([]);
  const loading = ref(false);
  const loadingMore = ref(false);
  const loadingPrevious = ref(false);
  const locating = ref(false);
  const startOffset = ref(0);
  const navigationMiss = ref<string | null>(null);
  const error = ref<string | null>(null);
  const truncated = ref(false);
  const nextOffset = ref(0);
  const selectedSha = ref<string | null>(null);
  const selectedShas = ref<string[]>([]);
  const details = ref<CommitDetails | null>(null);
  const changedFiles = ref<ChangedFile[]>([]);
  const detailsRequest = shallowRef<{
    current: () => boolean;
    promise: Promise<void>;
    cancel: () => void;
  } | null>(null);
  const detailsFailure = shallowRef<{ current: () => boolean; message: string } | null>(null);
  const detailsLoading = computed(() => detailsRequest.value?.current() ?? false);
  const detailsError = computed(() =>
    detailsFailure.value?.current() ? detailsFailure.value.message : null,
  );
  const filters = ref<LogFilters>(emptyFilters());
  const filterResetVersion = ref(0);
  const showGraphOptions = ref(false);
  const compactRefs = ref(true);
  const showTagNames = ref(true);
  const showLongEdges = ref(false);
  const indexStatus = ref<IndexStatus | null>(null);
  const annotationTarget = ref<{ sha: string } | null>(null);
  const goToInput = ref("");
  let foregroundRequest: {
    current: () => boolean;
    promise: Promise<void>;
    cancel: () => void;
  } | null = null;
  let navigationRequest: {
    revision: string;
    current: () => boolean;
    promise: Promise<string | undefined>;
    cancel: () => void;
  } | null = null;

  /** Monotonic generation — supersedes in-flight loads (dedupe / cancel). */
  let loadGen = 0;
  let indexGen = 0;
  let selectGen = 0;
  let selectionIntentGen = 0;
  let emptySelectionIntent: (() => boolean) | null = null;
  let activeDetailReads = 0;
  let lastDetailSelection = -Infinity;
  let detailsGen = 0;
  let detailsReady: (() => boolean) | null = null;
  let selectionAnchor: string | null = null;
  const workspace = useWorkspaceStore();
  const indexRebuilds = shallowRef(new Set<string>());
  const rebuildingIndex = computed(
    () => !!workspace.repoPath && indexRebuilds.value.has(workspacePathKey(workspace.repoPath)),
  );
  let disposed = false;
  onScopeDispose(() => {
    disposed = true;
    invalidateHistory();
    ++indexGen;
    invalidateSelection();
    emptySelectionIntent = null;
    indexRebuilds.value = new Set();
  });

  function cancelForegroundWait() {
    const previous = foregroundRequest;
    foregroundRequest = null;
    previous?.cancel();
  }

  function invalidateHistory() {
    ++loadGen;
    cancelForegroundWait();
    cancelNavigation();
    loading.value = false;
    loadingMore.value = false;
    loadingPrevious.value = false;
    navigationMiss.value = null;
  }

  function cancelNavigation() {
    const previous = navigationRequest;
    navigationRequest = null;
    previous?.cancel();
    locating.value = false;
  }

  function invalidateSelection() {
    cancelNavigation();
    ++selectGen;
    invalidateDetails();
  }

  function invalidateDetails() {
    ++detailsGen;
    detailsReady = null;
    const previous = detailsRequest.value;
    detailsRequest.value = null;
    previous?.cancel();
    detailsFailure.value = null;
  }

  // Same-focus gestures reuse details; a changed focus releases obsolete callers.
  watch(selectedSha, invalidateDetails, { flush: "sync" });

  function currentRepository() {
    const path = workspace.repoPath;
    const navigation = workspace.navigationToken();
    return () => workspace.repoPath === path && workspace.navigationToken() === navigation;
  }

  // A same-path reopen or root identity change can precede a new history load.
  // Release UI callers immediately; the backend job still tracks the real read.
  watch(
    () => [workspace.navigationToken(), workspace.repoId, workspace.isRepo],
    () => {
      invalidateHistory();
      invalidateSelection();
      ++indexGen;
      indexStatus.value = null;
      details.value = null;
      changedFiles.value = [];
    },
    { flush: "sync" },
  );

  watch(
    () => workspace.repoPath,
    () => {
      invalidateHistory();
      invalidateSelection();
      ++indexGen;
      annotationTarget.value = null;
      commits.value = [];
      details.value = null;
      changedFiles.value = [];
      selectedSha.value = null;
      selectedShas.value = [];
      selectionAnchor = null;
      emptySelectionIntent = null;
      nextOffset.value = 0;
      startOffset.value = 0;
      navigationMiss.value = null;
      truncated.value = false;
      loading.value = false;
      loadingMore.value = false;
      loadingPrevious.value = false;
      locating.value = false;
      error.value = null;
      indexStatus.value = null;
      clearAllFilters();
    },
    { flush: "sync" },
  );

  const activeFilterChips = computed(() => {
    const t = i18n.global.t;
    const chips: { key: string; label: string }[] = [];
    if (filters.value.text)
      chips.push({ key: "text", label: String(t("log.chipText", { value: filters.value.text })) });
    if (filters.value.authors?.length)
      chips.push({
        key: "authors",
        label: String(t("log.chipUser", { value: filters.value.authors.join(", ") })),
      });
    if (filters.value.since)
      chips.push({
        key: "since",
        label: String(t("log.chipSince", { value: filters.value.since })),
      });
    if (filters.value.until)
      chips.push({
        key: "until",
        label: String(t("log.chipUntil", { value: filters.value.until })),
      });
    if (filters.value.paths?.length)
      chips.push({
        key: "paths",
        label: String(t("log.chipPaths", { value: filters.value.paths.join(", ") })),
      });
    if (filters.value.revisions?.length)
      chips.push({
        key: "revisions",
        label: String(t("log.chipBranch", { value: filters.value.revisions.join(" ") })),
      });
    if (filters.value.firstParent)
      chips.push({ key: "firstParent", label: String(t("log.firstParent")) });
    if (filters.value.noMerges) chips.push({ key: "noMerges", label: String(t("log.noMerges")) });
    return chips;
  });

  watch(() => filterKey(filters.value), invalidateHistory, { flush: "sync" });

  function load(reset = true, background = false, options: { taskOwned?: boolean } = {}) {
    const label = reset ? (background ? "log.load:refresh" : "log.load:reset") : "log.loadMore";
    const pending = timedAsync(
      label,
      () => loadInner(reset, background, options.taskOwned ?? false),
      background || !reset ? 50 : 100,
    );
    if (!reset || background || disposed || !loading.value) return pending;
    const gen = loadGen;
    const repository = currentRepository();
    const repoId = workspace.repoId;
    const wait = cancellableWait(pending);
    const request = {
      current: () =>
        !disposed &&
        gen === loadGen &&
        repository() &&
        workspace.isRepo &&
        workspace.repoId === repoId &&
        loading.value,
      promise: wait.result.then(() => {}),
      cancel: wait.cancel,
    };
    request.promise = request.promise.finally(() => {
      // An obsolete wait must not release a newer query's shared promise.
      if (foregroundRequest === request) foregroundRequest = null;
    });
    foregroundRequest = request;
    // Explicit callers and the workspace opening task await the actual read.
    return pending;
  }

  async function loadInner(reset = true, background = false, taskOwned = false) {
    if (disposed) return;
    const isCurrentRepository = currentRepository();
    if (!workspace.repoPath || !workspace.repoId || !workspace.isRepo) {
      invalidateHistory();
      invalidateSelection();
      commits.value = [];
      selectedSha.value = null;
      selectedShas.value = [];
      details.value = null;
      changedFiles.value = [];
      truncated.value = false;
      loading.value = false;
      loadingMore.value = false;
      loadingPrevious.value = false;
      locating.value = false;
      startOffset.value = 0;
      nextOffset.value = 0;
      navigationMiss.value = null;
      selectionAnchor = null;
      emptySelectionIntent = null;
      return;
    }

    if (
      background &&
      (loading.value || locating.value || loadingPrevious.value || loadingMore.value)
    )
      return;
    if (
      !reset &&
      (loading.value ||
        loadingMore.value ||
        loadingPrevious.value ||
        locating.value ||
        !truncated.value)
    )
      return;

    const gen = ++loadGen;
    cancelForegroundWait();
    cancelNavigation();
    locating.value = false;
    loadingPrevious.value = false;
    navigationMiss.value = null;
    const path = workspace.repoPath;
    let previousSha = selectedSha.value;
    const selectionIntentAtStart = selectionIntentGen;
    let keepEmptySelection = false;
    if (reset) {
      if (!background) invalidateSelection();
      loading.value = !background;
      loadingMore.value = false;
      error.value = null;
    } else {
      loadingMore.value = true;
    }

    // Opening a workspace already owns the initial reads as one task. Later
    // user queries must still register independently, even during that opening.
    const jobs = background || taskOwned ? null : useJobsStore();
    const job = jobs?.begin(
      String(i18n.global.t(reset ? "log.loadingHistory" : "log.loadingMore")),
      path,
    );
    try {
      const backend = getBackend();
      let offset = reset ? 0 : nextOffset.value;
      let requestedCount = background ? Math.max(100, commits.value.length) : 100;
      const requestFilters = copyFilters(filters.value);
      let appendedStart = startOffset.value;
      const repoId = workspace.repoId;
      const readPage = (from: number, limit: number) =>
        backend.logQuery({ repoId, path, offset: from, limit, filters: requestFilters });
      const current = () => gen === loadGen && isCurrentRepository();
      let page: Awaited<ReturnType<typeof readPage>> | undefined;
      let refreshAnchor: { sha: string; index: number } | undefined;
      if (reset && background && commits.value[0]) {
        const first = commits.value[0].sha;
        // The first page usually contains the current top anchor, even after a push.
        // Reuse it both to verify the anchor and to display the updated commits.
        if (startOffset.value === 0) {
          page = await readPage(0, Math.min(1000, requestedCount));
          if (!current()) return;
          const index = page.commits.findIndex((commit) => commit.sha === first);
          if (index >= 0) requestedCount += index;
          else page = undefined;
        }
        if (!page) {
          const anchor = await backend.logLocate({
            path,
            revision: first,
            filters: requestFilters,
          });
          if (!current()) return;
          if (anchor.offset !== null) {
            if (startOffset.value === 0 && anchor.offset <= 1000) requestedCount += anchor.offset;
            else offset = anchor.offset;
            refreshAnchor = { sha: first, index: anchor.offset - offset };
          }
        }
      } else if (!reset && commits.value.length) {
        const tail = commits.value[commits.value.length - 1]!.sha;
        // Read the boundary and next page from one Git snapshot. Only a shifted
        // or removed boundary needs the more expensive exact history lookup.
        const overlap = await readPage(Math.max(0, offset - 1), requestedCount + 1);
        if (!current()) return;
        if (overlap.commits[0]?.sha === tail) {
          page = { ...overlap, commits: overlap.commits.slice(1) };
        } else {
          const anchor = await backend.logLocate({ path, revision: tail, filters: requestFilters });
          if (!current()) return;
          if (anchor.offset === null) throw new Error(String(i18n.global.t("log.historyChanged")));
          offset = anchor.offset + 1;
          appendedStart = Math.max(0, startOffset.value + offset - nextOffset.value);
          // Locate and query can observe different Git histories. Include the
          // tail again so a second shift cannot silently skip or splice commits.
          const relocated = await readPage(anchor.offset, requestedCount + 1);
          if (!current()) return;
          if (relocated.commits[0]?.sha !== tail)
            throw new Error(String(i18n.global.t("log.historyChanged")));
          page = { ...relocated, commits: relocated.commits.slice(1) };
        }
      }
      page ??= await readPage(offset, Math.min(1000, requestedCount));
      if (!current()) return;
      // The backend caps each page at 1000. Preserve an already scrolled
      // history during refresh instead of silently dropping its later pages.
      if (reset && background && page.truncated && page.commits.length < requestedCount) {
        // Accumulate privately: no partial refresh reaches the list. Each read
        // includes the previous tail because separate Git queries can shift.
        page = { ...page, commits: [...page.commits] };
        const seen = new Set(page.commits.map((commit) => commit.sha));
        while (page.truncated && page.commits.length < requestedCount) {
          const tail = page.commits.at(-1)?.sha;
          if (!tail) throw new Error(String(i18n.global.t("log.historyChanged")));
          const next = await readPage(
            Math.max(0, page.nextOffset - 1),
            Math.min(1000, requestedCount - page.commits.length + 1),
          );
          if (!current()) return;
          const added = next.commits.slice(1);
          if (
            next.commits[0]?.sha !== tail ||
            next.nextOffset !== page.nextOffset + added.length ||
            (!added.length && next.truncated)
          )
            throw new Error(String(i18n.global.t("log.historyChanged")));
          for (const commit of added) {
            if (seen.has(commit.sha)) throw new Error(String(i18n.global.t("log.historyChanged")));
            seen.add(commit.sha);
          }
          page.commits.push(...added);
          page.nextOffset = next.nextOffset;
          page.truncated = next.truncated;
        }
      }
      if (refreshAnchor && page.commits[refreshAnchor.index]?.sha !== refreshAnchor.sha)
        throw new Error(String(i18n.global.t("log.historyChanged")));

      if (reset) {
        startOffset.value = offset;
        const windowChanged = !sameCommitWindow(commits.value, page.commits);
        const interacted = selectionIntentGen !== selectionIntentAtStart;
        const preserveSelection = background || interacted;
        const previousFocus = selectedSha.value;
        if (preserveSelection) {
          keepEmptySelection =
            !previousFocus &&
            !selectedShas.value.length &&
            (interacted || !!emptySelectionIntent?.());
        }
        if (preserveSelection && (windowChanged || interacted)) {
          // Background refresh and choices made during a foreground query
          // retain surviving selections, with a valid focus and range anchor.
          const known = new Set(page.commits.map((commit) => commit.sha));
          const surviving = selectedShas.value.filter((sha) => known.has(sha));
          if (surviving.length !== selectedShas.value.length) selectedShas.value = surviving;
          if (!previousFocus || !known.has(previousFocus))
            selectedSha.value = selectedShas.value.at(-1) ?? null;
          if (selectionAnchor && !known.has(selectionAnchor)) selectionAnchor = selectedSha.value;
          // If every new choice disappeared, use the first actual result, not
          // an earlier selection from before the user's latest gesture.
          previousSha = selectedSha.value;
        }
        const nextSelected = preserveSelection
          ? page.commits.find((c) => c.sha === selectedSha.value)
          : undefined;
        const previousSelected =
          windowChanged && nextSelected
            ? commits.value.find((c) => c.sha === selectedSha.value)
            : undefined;
        if (windowChanged) commits.value = page.commits;
        truncated.value = page.truncated;
        nextOffset.value = page.nextOffset;
        if (!nextSelected) {
          invalidateSelection();
          selectedSha.value = null;
          selectedShas.value = [];
          details.value = null;
          changedFiles.value = [];
        } else if (windowChanged || previousFocus !== selectedSha.value) {
          // A replacement object can change metadata under the same displayed SHA.
          // Supersede even pending details, preserving the selection and its anchor.
          if (
            previousFocus !== selectedSha.value ||
            !previousSelected ||
            !sameCommitMetadata(previousSelected, nextSelected)
          ) {
            ++selectGen;
            void readSelectedDetails().catch((e) => {
              toast({
                title: String(i18n.global.t("log.failed")),
                description: formatErrorMessage(e),
              });
            });
          }
        }
      } else {
        const seen = new Set(commits.value.map((c) => c.sha));
        const added = page.commits.filter((c) => !seen.has(c.sha));
        if (added.length === 0) {
          // Empty / duplicate page → stop infinite spinner loops.
          truncated.value = false;
        } else {
          commits.value = [...commits.value, ...added];
          truncated.value = page.truncated;
        }
        startOffset.value = appendedStart;
        nextOffset.value = page.nextOffset;
      }

      void refreshIndexStatus();
    } catch (e) {
      if (gen !== loadGen || !isCurrentRepository()) return;
      const msg = formatErrorMessage(e);
      if (reset && (!background || !commits.value.length)) {
        error.value = msg;
      } else {
        // Keep existing rows; never leave load-more spinning forever.
        toast({
          title: String(i18n.global.t(background ? "log.refreshFailed" : "log.loadMoreFailed")),
          description: msg,
        });
      }
    } finally {
      if (job) jobs?.finished(job);
      if (gen === loadGen) {
        loading.value = false;
        loadingMore.value = false;
      }
    }

    // Select after clearing loading so a hung details IPC cannot pin the spinner.
    if (
      gen === loadGen &&
      isCurrentRepository() &&
      reset &&
      !keepEmptySelection &&
      !(background && emptySelectionIntent?.()) &&
      !error.value &&
      !selectedSha.value &&
      commits.value[0]
    ) {
      const target = commits.value.find((c) => c.sha === previousSha) ?? commits.value[0];
      void selectInner(target.sha).catch((e) => {
        toast({
          title: String(i18n.global.t("log.failed")),
          description: formatErrorMessage(e),
        });
      });
    }
  }

  async function select(
    sha: string,
    multi = false,
    range = false,
    selectionOrder?: SelectionOrder,
  ) {
    if (disposed) return;
    ++selectionIntentGen;
    await selectInner(sha, multi, range, selectionOrder);
  }

  async function selectInner(
    sha: string,
    multi = false,
    range = false,
    selectionOrder?: SelectionOrder,
  ) {
    if (disposed) return;
    // Every selection gesture supersedes an earlier go-to, even if its focus
    // stays unchanged. Details have a separate lifetime so they can be reused.
    cancelNavigation();
    ++selectGen;
    if (range && selectionAnchor) {
      if (typeof selectionOrder === "function") {
        selectedShas.value = selectionOrder(selectionAnchor, sha);
      } else {
        const order = selectionOrder ?? commits.value.map((commit) => commit.sha);
        const start = order.indexOf(selectionAnchor);
        const end = order.indexOf(sha);
        selectedShas.value =
          start >= 0 && end >= 0
            ? order.slice(Math.min(start, end), Math.max(start, end) + 1)
            : [sha];
      }
      selectedSha.value = sha;
    } else if (multi) {
      if (selectedShas.value.includes(sha)) {
        selectedShas.value = selectedShas.value.filter((s) => s !== sha);
      } else {
        selectedShas.value = [...selectedShas.value, sha];
      }
      selectedSha.value = selectedShas.value.includes(sha)
        ? sha
        : (selectedShas.value.at(-1) ?? null);
      selectionAnchor = selectedSha.value;
    } else {
      selectedSha.value = sha;
      selectedShas.value = [sha];
      selectionAnchor = sha;
    }
    // Remember deliberate deselection even across empty background results.
    // A new repository navigation or any actual selection invalidates it.
    emptySelectionIntent = selectedSha.value ? null : currentRepository();
    await ensureSelectedDetails();
  }

  async function selectAll(selectionOrder?: readonly string[], focusSha = selectedSha.value) {
    if (disposed) return;
    const known = new Set(commits.value.map((commit) => commit.sha));
    // Deferred graph/tree rows can lag a replacement query. Never select a
    // removed commit, duplicate a row or implicitly select an unloaded page.
    const shas = selectionOrder ? selectionOrder.filter((sha) => known.delete(sha)) : [...known];
    if (!shas.length) return;
    ++selectionIntentGen;
    ++selectGen;
    cancelNavigation();
    selectedShas.value = shas;
    selectedSha.value = focusSha && shas.includes(focusSha) ? focusSha : shas[0]!;
    selectionAnchor = selectedSha.value;
    emptySelectionIntent = null;
    await ensureSelectedDetails();
  }

  async function ensureSelectedDetails() {
    const pending = detailsRequest.value;
    if (pending?.current()) {
      // The original reader owns error feedback; repeated clicks only join it.
      await pending.promise.catch(() => {});
      return;
    }
    if (detailsReady?.()) return;
    await readSelectedDetails();
  }

  async function retryDetails() {
    if (disposed || detailsLoading.value || !selectedSha.value || !workspace.isRepo) return;
    // A retry only reads the focused commit; it must not collapse a Ctrl/Shift
    // selection or move the anchor used by the next range extension.
    cancelNavigation();
    ++selectGen;
    ++selectionIntentGen;
    await readSelectedDetails();
  }

  async function readSelectedDetails() {
    invalidateDetails();
    const gen = detailsGen;
    const path = workspace.repoPath;
    const repoId = workspace.repoId;
    const target = selectedSha.value;
    const isCurrentRepository = currentRepository();
    details.value = null;
    changedFiles.value = [];
    detailsRequest.value = null;
    detailsFailure.value = null;
    detailsReady = null;
    if (disposed || !path || !repoId || !workspace.isRepo || !target) return;
    const current = () =>
      !disposed &&
      gen === detailsGen &&
      selectedSha.value === target &&
      workspace.isRepo &&
      workspace.repoId === repoId &&
      isCurrentRepository();
    const request = { current, promise: Promise.resolve(), cancel: () => {} };
    detailsRequest.value = request;
    const backend = getBackend();
    const jobs = useJobsStore();
    let job: string | undefined;
    // Give rapid selections a short quiet period once two native read pairs
    // overlap. A slow obsolete Git process must not block the latest selection.
    let dispatch = Promise.resolve();
    let cancelDelay: (() => void) | undefined;
    const burstWindowMs = 40;
    const now = performance.now();
    const rapidSelection = now - lastDetailSelection < burstWindowMs;
    lastDetailSelection = now;
    if (activeDetailReads >= 2 && rapidSelection) {
      dispatch = new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, burstWindowMs);
        cancelDelay = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
    const reads = [
      dispatch.then(() => {
        if (!current()) return null;
        job = jobs.begin(
          String(i18n.global.t("log.loadingDetails", { sha: target.slice(0, 7) })),
          path,
        );
        activeDetailReads++;
        return backend.logCommitDetails({ path, sha: target });
      }),
      dispatch.then(() =>
        current() ? backend.logChangedFiles({ path, sha: target }) : [],
      ),
    ] as const;
    // A dispatched pair stays in the queue until both reads settle, even on an early failure.
    void Promise.allSettled(reads).then(() => {
      if (job !== undefined) {
        activeDetailReads--;
        jobs.finished(job);
      }
    });
    const operation = (async () => {
      try {
        const [d, files] = await Promise.all(reads);
        if (!current()) return;
        details.value = d;
        changedFiles.value = files;
        detailsReady = current;
      } catch (e) {
        if (!current()) return;
        details.value = null;
        changedFiles.value = [];
        detailsFailure.value = { current, message: formatErrorMessage(e) };
        throw e;
      } finally {
        if (detailsRequest.value === request) detailsRequest.value = null;
      }
    })();
    const wait = cancellableWait(operation);
    request.cancel = () => {
      cancelDelay?.();
      wait.cancel();
    };
    request.promise = wait.result.then(() => {});
    await request.promise;
  }

  async function loadMore() {
    if (!truncated.value || loading.value || loadingMore.value) return;
    await load(false);
  }

  async function loadPrevious() {
    const isCurrentRepository = currentRepository();
    const path = workspace.repoPath;
    const first = commits.value[0];
    if (
      disposed ||
      !path ||
      !workspace.isRepo ||
      !workspace.repoId ||
      !first ||
      !startOffset.value ||
      loading.value ||
      loadingMore.value ||
      loadingPrevious.value ||
      locating.value
    )
      return;
    const gen = ++loadGen;
    cancelForegroundWait();
    loadingPrevious.value = true;
    const current = () => !disposed && gen === loadGen && isCurrentRepository();
    const jobs = useJobsStore();
    const job = jobs.begin(String(i18n.global.t("log.loadNewer")), path);
    try {
      const backend = getBackend();
      const requestFilters = copyFilters(filters.value);
      const anchor = await backend.logLocate({
        path,
        revision: first.sha,
        filters: requestFilters,
      });
      if (!current()) return;
      if (anchor.offset === null) throw new Error(String(i18n.global.t("log.historyChanged")));
      const offset = Math.max(0, anchor.offset - 100);
      const count = anchor.offset - offset;
      // Locate and query are separate Git snapshots. Read the join commit too,
      // including at offset zero, so a shifted history cannot silently leave a gap.
      const page = await backend.logQuery({
        repoId: workspace.repoId,
        path,
        offset,
        limit: count + 1,
        filters: requestFilters,
      });
      if (!current()) return;
      if (page.commits.length !== count + 1 || page.commits[count]?.sha !== first.sha)
        throw new Error(String(i18n.global.t("log.historyChanged")));
      const known = new Set(commits.value.map((c) => c.sha));
      const added = page.commits.slice(0, count).filter((c) => !known.has(c.sha));
      if (added.length) commits.value = [...added, ...commits.value];
      nextOffset.value += anchor.offset - startOffset.value;
      startOffset.value = offset;
    } catch (e) {
      if (current())
        toast({
          title: String(i18n.global.t("log.loadMoreFailed")),
          description: formatErrorMessage(e),
        });
    } finally {
      jobs.finished(job);
      if (gen === loadGen) loadingPrevious.value = false;
    }
  }

  function setTextFilter(text: string) {
    filters.value = { ...filters.value, text: text || null };
  }

  function setAuthorFilter(author: string) {
    filters.value = {
      ...filters.value,
      authors: author ? [author] : [],
    };
  }

  function setDatePreset(preset: "24h" | "7d" | "all") {
    if (preset === "all") {
      filters.value = { ...filters.value, since: null, until: null };
      return;
    }
    filters.value = {
      ...filters.value,
      since: preset === "24h" ? "24.hours" : "7.days",
      until: null,
    };
  }

  function setPathsFilter(paths: string[]) {
    filters.value = { ...filters.value, paths };
  }

  function setRevisions(revisions: string[]) {
    filters.value = { ...filters.value, revisions };
  }

  function setOrder(order: LogOrder) {
    filters.value = { ...filters.value, order };
  }

  function toggleFirstParent() {
    filters.value = { ...filters.value, firstParent: !filters.value.firstParent };
  }

  function toggleNoMerges() {
    filters.value = { ...filters.value, noMerges: !filters.value.noMerges };
  }

  function clearFilter(key: string) {
    const next = { ...filters.value };
    switch (key) {
      case "text":
        next.text = null;
        break;
      case "authors":
        next.authors = [];
        break;
      case "since":
        next.since = null;
        break;
      case "until":
        next.until = null;
        break;
      case "paths":
        next.paths = [];
        break;
      case "revisions":
        next.revisions = [];
        break;
      case "firstParent":
        next.firstParent = false;
        break;
      case "noMerges":
        next.noMerges = false;
        break;
    }
    filters.value = next;
  }

  function clearAllFilters() {
    filters.value = emptyFilters();
    filterResetVersion.value++;
  }

  async function applyFilters() {
    if (disposed) return () => false;
    // Explicit load() callers (refresh and repository writes) always read anew.
    let pending = foregroundRequest?.current() ? foregroundRequest.promise : undefined;
    if (!pending) {
      const read = load(true);
      // load creates the shared UI wait synchronously. Invalid/no-op reads
      // have no foreground request and can simply finish on their own.
      pending = foregroundRequest?.promise ?? read;
    }
    const gen = loadGen;
    const repository = currentRepository();
    const repoId = workspace.repoId;
    const selectionIntent = selectionIntentGen;
    await pending;
    const selection = selectGen;
    // A view may await graph/tree layout before scrolling. Keep the completed
    // query's ownership check live through that wait and later user navigation.
    return () =>
      !disposed &&
      gen === loadGen &&
      repository() &&
      workspace.isRepo &&
      workspace.repoId === repoId &&
      selectionIntent === selectionIntentGen &&
      selection === selectGen &&
      !error.value;
  }

  async function goToHashOrRef(revision = goToInput.value.trim()) {
    const active = navigationRequest;
    if (active?.revision === revision && active.current()) {
      // The original caller owns reveal/focus and error feedback. Repeated
      // arrows join the same work without replacing it or replaying its UI.
      await active.promise.catch(() => {});
      return;
    }
    if (disposed || !revision || !workspace.isRepo || !workspace.repoPath || !workspace.repoId)
      return;
    cancelNavigation();
    const repository = currentRepository();
    const repoId = workspace.repoId;
    const selection = selectGen;
    const wait = cancellableWait(locateCommit(revision));
    const pending = wait.result.then((result) => (result.cancelled ? undefined : result.value));
    const gen = loadGen;
    const request = {
      revision,
      current: () =>
        !disposed &&
        gen === loadGen &&
        selection === selectGen &&
        repository() &&
        workspace.repoId === repoId &&
        locating.value,
      promise: pending,
      cancel: wait.cancel,
    };
    navigationRequest = request;
    try {
      return await pending;
    } finally {
      if (navigationRequest === request) navigationRequest = null;
    }
  }

  async function locateCommit(revision: string) {
    const isCurrentRepository = currentRepository();
    const path = workspace.repoPath;
    if (disposed || !revision || !path || !workspace.repoId) return;
    const gen = ++loadGen;
    cancelForegroundWait();
    locating.value = true;
    loading.value = false;
    loadingMore.value = false;
    loadingPrevious.value = false;
    navigationMiss.value = null;
    const selectionAtStart = selectGen;
    const requestFilters = copyFilters(filters.value);
    const jobs = useJobsStore();
    const job = jobs.begin(`${i18n.global.t("log.locating")} · ${revision}`, path);
    try {
      const backend = getBackend();
      const location = await backend.logLocate({ path, revision, filters: requestFilters });
      if (gen !== loadGen || !isCurrentRepository() || selectionAtStart !== selectGen) return;
      if (location.offset === null) {
        navigationMiss.value = location.sha;
        return;
      }
      if (!commits.value.some((c) => c.sha === location.sha)) {
        // Open a bounded window around the target. Loading every preceding page
        // would make a jump near the root of a large repository unresponsive.
        const offset = Math.max(0, location.offset - 50);
        const page = await backend.logQuery({
          repoId: workspace.repoId!,
          path,
          offset,
          limit: 150,
          filters: requestFilters,
        });
        if (gen !== loadGen || !isCurrentRepository() || selectionAtStart !== selectGen) return;
        if (!page.commits.some((c) => c.sha === location.sha)) {
          throw new Error(String(i18n.global.t("log.historyChanged")));
        }
        commits.value = page.commits;
        startOffset.value = offset;
        nextOffset.value = page.nextOffset;
        truncated.value = page.truncated;
      }
      error.value = null;
      // This successful lookup owns the selection it is about to publish.
      // Detach first so select() only cancels competing navigation gestures.
      navigationRequest = null;
      locating.value = false;
      // Selection is synchronous; its details read has its own task and local
      // error/retry panel. Reveal the target without waiting for that read.
      void select(location.sha).catch(() => {
        // readSelectedDetails publishes only the current selection's error.
      });
      return location.sha;
    } catch (e) {
      if (gen === loadGen && isCurrentRepository() && selectionAtStart === selectGen) throw e;
    } finally {
      jobs.finished(job);
      if (gen === loadGen) locating.value = false;
    }
  }

  async function revealNavigationTarget() {
    const sha = navigationMiss.value;
    if (!sha) return;
    clearAllFilters();
    return await goToHashOrRef(sha);
  }

  async function refreshIndexStatus() {
    const path = workspace.repoPath;
    // A read taken while rebuilding may still see the previous index. The
    // rebuild result owns publication until it finishes for this repository.
    if (disposed || !path || !workspace.isRepo || rebuildingIndex.value) return;
    const gen = ++indexGen;
    const repoId = workspace.repoId;
    const isCurrentRepository = currentRepository();
    // Index metadata describes the repository, not the filtered history window.
    const current = () =>
      !disposed &&
      gen === indexGen &&
      isCurrentRepository() &&
      workspace.isRepo &&
      workspace.repoId === repoId;
    try {
      const result = await getBackend().logIndexStatus({ path });
      if (current()) indexStatus.value = result;
    } catch {
      if (current()) indexStatus.value = null;
    }
  }

  async function rebuildIndex() {
    const path = workspace.repoPath;
    if (disposed || !path || !workspace.isRepo) return;
    const key = workspacePathKey(path);
    if (indexRebuilds.value.has(key)) return;
    indexRebuilds.value = new Set([...indexRebuilds.value, key]);
    const gen = ++indexGen;
    const repoId = workspace.repoId;
    const isCurrentRepository = currentRepository();
    // The index belongs to the repository, independently of Log filters/pages.
    const current = () =>
      !disposed &&
      gen === indexGen &&
      isCurrentRepository() &&
      workspace.isRepo &&
      workspace.repoId === repoId;
    try {
      const result = await getBackend().logIndexRebuild({ path });
      if (current()) indexStatus.value = result;
    } catch (e) {
      if (!current()) return;
      toast({
        title: String(i18n.global.t("log.rebuildIndex")),
        description: formatErrorMessage(e),
      });
    } finally {
      const pending = new Set(indexRebuilds.value);
      pending.delete(key);
      indexRebuilds.value = pending;
      // Switching away and back keeps the actual work deduplicated. Do not
      // publish an old navigation's result; read the current status instead.
      if (!current() && !disposed && sameWorkspacePath(workspace.repoPath, path))
        await refreshIndexStatus();
    }
  }

  function copySelectedSha() {
    const sha = selectedSha.value;
    if (!sha) return;
    void writeClipboardText(sha);
  }

  return {
    commits,
    loading,
    loadingMore,
    loadingPrevious,
    locating,
    startOffset,
    navigationMiss,
    error,
    truncated,
    selectedSha,
    selectedShas,
    details,
    changedFiles,
    detailsLoading,
    detailsError,
    filters,
    filterResetVersion,
    showGraphOptions,
    compactRefs,
    showTagNames,
    showLongEdges,
    indexStatus,
    rebuildingIndex,
    annotationTarget,
    goToInput,
    activeFilterChips,
    load,
    select,
    selectAll,
    retryDetails,
    loadMore,
    loadPrevious,
    setTextFilter,
    setAuthorFilter,
    setDatePreset,
    setPathsFilter,
    setRevisions,
    setOrder,
    toggleFirstParent,
    toggleNoMerges,
    clearFilter,
    clearAllFilters,
    applyFilters,
    goToHashOrRef,
    revealNavigationTarget,
    refreshIndexStatus,
    rebuildIndex,
    copySelectedSha,
  };
});
