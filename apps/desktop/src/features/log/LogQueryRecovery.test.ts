import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { createPinia, getActivePinia, setActivePinia } from "pinia";
import { nextTick, reactive, ref } from "vue";
import { useLogStore } from "@/stores/logStore";
import { useJobsStore } from "@/stores/jobsStore";
import LogView from "./LogView.vue";
import LogToolbarFilters from "./LogToolbarFilters.vue";

const mocks = vi.hoisted(() => ({
  backend: {
    logQuery: vi.fn(),
    logIndexStatus: vi.fn(),
    logCommitDetails: vi.fn(),
    logChangedFiles: vi.fn(),
    logLocate: vi.fn(),
  },
  ws: {} as any,
  toast: vi.fn(),
  scroll: vi.fn(),
  mode: "flat",
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks.backend }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.ws }));
vi.mock("@/stores/settingsStore", () => ({
  useSettingsStore: () => ({ settings: { git: { logListMode: mocks.mode } } }),
}));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => ({ remotes: [] }) }));
vi.mock("@/stores/compareStore", () => ({ useCompareStore: () => ({ tabs: [] }) }));
vi.mock("@/stores/historyStore", () => ({ useHistoryStore: () => ({}) }));
vi.mock("@/stores/repoAtRevStore", () => ({ useRepoAtRevStore: () => ({}) }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({}) }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => ({}) }));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => ({}) }));
vi.mock("@/composables/useConfirm", () => ({ confirmDialog: vi.fn(), promptDialog: vi.fn() }));
vi.mock("@/composables/useToast", () => ({ toast: mocks.toast }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key, locale: ref("en") }) }));

const commit = (sha: string) => ({
  sha,
  shortSha: sha,
  parents: [],
  refs: [],
  subject: sha,
  author: "QA",
  authorEmail: "qa@example.invalid",
  authorTime: 1,
  graph: { lane: 0, edges: [], color: 0 },
});
const page = (sha?: string) => ({
  commits: sha ? [commit(sha)] : [],
  truncated: false,
  nextOffset: sha ? 1 : 0,
});
function deferred<T = ReturnType<typeof page>>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

let wrapper: ReturnType<typeof shallowMount> | undefined;
let frames: Map<number, FrameRequestCallback>;
let frameId = 0;
async function settle() {
  await flushPromises();
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach((callback) => callback(performance.now()));
  await nextTick();
  await flushPromises();
}
function mountView() {
  wrapper = shallowMount(LogView, {
    attachTo: document.body,
    global: {
      plugins: [getActivePinia()!],
      stubs: {
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        ErrorState: false,
        EmptyState: false,
        Tip: { template: "<span><slot /></span>" },
        Button: { template: "<button><slot /></button>" },
        VirtualList: {
          props: ["items", "scrollRole"],
          methods: { scrollToIndex: mocks.scroll },
          template:
            '<div :role="scrollRole"><slot v-for="(item, index) in items" :item="item" :index="index" /></div>',
        },
      },
    },
  });
  return wrapper;
}
function button(text: string) {
  const result = wrapper!.findAll("button").find((item) => item.text() === text);
  expect(result, `button ${text} must remain reachable`).toBeDefined();
  return result!;
}
function field(name: string) {
  return wrapper!.get<HTMLInputElement>(`input[placeholder="log.${name}Placeholder"]`);
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.mode = "flat";
  setActivePinia(createPinia());
  frames = new Map();
  frameId = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  mocks.ws = reactive({
    repoPath: "A",
    repoId: "A",
    isRepo: true,
    generation: 0,
    navigationToken: () => mocks.ws.generation,
  });
  mocks.backend.logQuery.mockResolvedValue(page());
  mocks.backend.logCommitDetails.mockImplementation(async ({ sha }) => ({
    ...commit(sha),
    body: "",
  }));
  mocks.backend.logChangedFiles.mockResolvedValue([]);
  mocks.backend.logIndexStatus.mockResolvedValue(null);
  mocks.backend.logLocate.mockResolvedValue({ sha: "target", offset: 1 });
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  useLogStore().$dispose();
  useJobsStore().$dispose();
  vi.unstubAllGlobals();
});

it("keeps filter inputs and an accessible retry when the first history query fails", async () => {
  mocks.backend.logQuery.mockRejectedValueOnce(new Error("cannot read repository"));
  const view = mountView();
  await settle();
  expect(view.find('input[placeholder="log.searchPlaceholder"]').exists()).toBe(true);
  expect(view.findComponent(LogToolbarFilters).exists()).toBe(true);
  expect(view.get('[role="alert"]').text()).toContain("cannot read repository");
  expect(view.text()).not.toContain("log.noMatchesTitle");
  button("log.retryLoadMore");
});

it("corrects an invalid branch in place without exposing stale rows as matching results", async () => {
  mocks.backend.logQuery.mockResolvedValueOnce(page("previous history"));
  const view = mountView();
  await settle();
  mocks.backend.logQuery.mockRejectedValueOnce(new Error("bad revision missing-branch"));
  view.getComponent(LogToolbarFilters).vm.$emit("change", { revisions: ["missing-branch"] });
  await settle();
  expect(useLogStore().filters.revisions).toEqual(["missing-branch"]);
  expect(view.findAll('[role="option"]')).toHaveLength(0);
  expect(view.get('[role="alert"]').text()).toContain("bad revision");
  mocks.backend.logQuery.mockResolvedValueOnce(page("correct history"));
  view.getComponent(LogToolbarFilters).vm.$emit("change", { revisions: ["main"] });
  await settle();
  expect(mocks.backend.logQuery.mock.lastCall![0].filters.revisions).toEqual(["main"]);
  expect(view.find('[role="alert"]').exists()).toBe(false);
  expect(view.get('[role="option"]').text()).toContain("correct history");
});

it.each(["search"])(
  "keeps %s drafts local during composition, consumed, repeated and modified Enter",
  async (name) => {
    mocks.backend.logQuery.mockResolvedValue(page("existing"));
    mountView();
    await settle();
    const log = useLogStore();
    const filters = JSON.stringify(log.filters);
    await field(name).setValue("中文草稿");
    mocks.backend.logQuery.mockClear();
    const effects = [];
    for (const options of [
      { isComposing: true },
      { keyCode: 229 },
      { consumed: true },
      { repeat: true },
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
      { shiftKey: true },
    ]) {
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
        ...options,
      });
      if ("consumed" in options) event.preventDefault();
      field(name).element.dispatchEvent(event);
      await settle();
      effects.push({
        queries: mocks.backend.logQuery.mock.calls.length,
        filters: JSON.stringify(log.filters),
        selection: log.selectedSha,
        draft: field(name).element.value,
      });
    }
    expect(effects).toEqual(
      Array.from({ length: 8 }, () => ({
        queries: 0,
        filters,
        selection: "existing",
        draft: "中文草稿",
      })),
    );
  },
);

it("applies text once per Enter, combines picker selections, and accepts a later query", async () => {
  const view = mountView();
  await settle();
  await field("search").setValue("修复");
  view.getComponent(LogToolbarFilters).vm.$emit("change", { authors: ["QA"], revisions: ["main"], paths: ["src/a.ts"] });
  await settle();
  mocks.backend.logQuery.mockClear();
  await field("search").trigger("keydown", { key: "Enter" });
  await settle();
  expect(mocks.backend.logQuery).toHaveBeenCalledTimes(1);
  expect(mocks.backend.logQuery.mock.lastCall![0].filters).toMatchObject({
    text: "修复",
    authors: ["QA"],
    revisions: ["main"],
    paths: ["src/a.ts"],
  });
  await field("search").trigger("keydown", { key: "Enter", repeat: true });
  await field("search").trigger("keydown", { key: "Enter", repeat: true });
  await settle();
  expect(mocks.backend.logQuery).toHaveBeenCalledTimes(1);
  view.getComponent(LogToolbarFilters).vm.$emit("change", { authors: ["Other author"] });
  await settle();
  expect(mocks.backend.logQuery).toHaveBeenCalledTimes(2);
  expect(mocks.backend.logQuery.mock.lastCall![0].filters.authors).toEqual(["Other author"]);
});

it("retries again after another failure and restores a useful keyboard focus", async () => {
  const log = useLogStore();
  log.setTextFilter("release");
  mocks.backend.logQuery.mockRejectedValueOnce(new Error("temporarily offline"));
  mountView();
  await settle();
  mocks.backend.logQuery.mockRejectedValueOnce(new Error("still offline"));
  await button("log.retryLoadMore").trigger("click");
  await settle();
  expect(wrapper!.get('[role="alert"]').text()).toContain("still offline");
  expect(log.filters.text).toBe("release");
  expect(document.activeElement).toBe(field("search").element);
  mocks.backend.logQuery.mockResolvedValueOnce(page("release found"));
  await button("log.retryLoadMore").trigger("click");
  await settle();
  expect(log.selectedSha).toBe("release found");
  expect(wrapper!.find('[role="alert"]').exists()).toBe(false);
  expect(document.activeElement).toBe(field("search").element);
});

it.each(["clear", "chip"])("recovers a failed filter using %s", async (action) => {
  useLogStore().setRevisions(["missing-branch"]);
  mocks.backend.logQuery.mockRejectedValueOnce(new Error("bad revision"));
  mountView();
  await settle();
  mocks.backend.logQuery.mockResolvedValueOnce(page("unfiltered history"));
  await button(action === "clear" ? "log.clear" : "log.chipBranch ×").trigger("click");
  await settle();
  expect(useLogStore().filters.revisions).toEqual([]);
  expect(wrapper!.getComponent(LogToolbarFilters).props("filters").revisions).toEqual([]);
  expect(useLogStore().selectedSha).toBe("unfiltered history");
});

it("announces a pending query and keeps its task until it returns a genuine empty result", async () => {
  const pending = deferred();
  mocks.backend.logQuery.mockReturnValueOnce(pending.promise);
  const view = mountView();
  await settle();
  expect(view.text()).not.toContain("log.noMatchesTitle");
  const loading = view.get('[role="status"]');
  const history = view.get('[role="listbox"]').element.closest('[aria-busy="true"]');
  expect(loading.text()).toContain("log.loadingHistory");
  expect(history).not.toBeNull();
  // The loading announcement must remain exposed while the result list is busy.
  expect(loading.element.closest('[aria-busy="true"]')).toBeNull();
  expect(useJobsStore().running).toEqual([
    expect.objectContaining({ title: "log.loadingHistory", message: "A" }),
  ]);
  pending.resolve(page());
  await settle();
  expect(view.text()).toContain("log.noMatchesTitle");
  expect(view.find('[aria-busy="true"]').exists()).toBe(false);
  expect(useJobsStore().count).toBe(0);
});

it.each(["apply", "enter"])(
  "shares pending history when the same drafts are submitted through %s",
  async (action) => {
    const pending = deferred();
    mocks.backend.logQuery.mockReturnValue(pending.promise);
    mountView();
    await settle();
    for (let i = 0; i < 3; i++) {
      if (action === "apply") await button("common.apply").trigger("click");
      else await field("search").trigger("keydown", { key: "Enter" });
    }
    const reads = mocks.backend.logQuery.mock.calls.length;
    const tasks = useJobsStore().count;
    pending.resolve(page("one result"));
    await settle();
    expect(reads).toBe(1);
    expect(tasks).toBe(1);
    expect(useLogStore().selectedSha).toBe("one result");
    expect(useJobsStore().count).toBe(0);
  },
);

it("shows stable apply-button progress and allows changed drafts to replace a pending query", async () => {
  const old = deferred();
  const current = deferred();
  mocks.backend.logQuery.mockReturnValueOnce(old.promise).mockReturnValue(current.promise);
  mountView();
  await settle();
  const apply = button("common.apply");
  expect(apply.attributes("aria-busy")).toBe("true");
  expect(apply.find(".animate-spin").exists()).toBe(true);
  expect(apply.attributes("disabled")).toBeUndefined();
  await field("search").setValue("new query");
  await apply.trigger("click");
  await field("search").trigger("keydown", { key: "Enter" });
  const reads = mocks.backend.logQuery.mock.calls.length;
  old.resolve(page("old result"));
  await settle();
  expect(useLogStore().loading).toBe(true);
  current.resolve(page("new result"));
  await settle();
  expect(reads).toBe(2);
  expect(useLogStore().selectedSha).toBe("new result");
  expect(button("common.apply").attributes("aria-busy")).toBe("false");
  expect(button("common.apply").find(".animate-spin").exists()).toBe(false);
  expect(useJobsStore().count).toBe(0);
});

it.each(["flat", "tree"].flatMap((mode) => [false, true].map((fails) => ({ mode, fails }))))(
  "keeps a newer $mode query viewport when an older Apply ends (failure=$fails)",
  async ({ mode, fails }) => {
    mocks.mode = mode;
    mocks.backend.logQuery.mockResolvedValue(page("initial"));
    mountView();
    await settle();
    const old = deferred();
    mocks.backend.logQuery.mockReturnValueOnce(old.promise);
    await field("search").setValue("old");
    await button("common.apply").trigger("click");
    mocks.backend.logQuery.mockResolvedValue(page("new result"));
    await field("search").setValue("new");
    await button("common.apply").trigger("click");
    await settle();
    expect(mocks.scroll).toHaveBeenCalledWith(0);
    mocks.scroll.mockClear();
    if (fails) old.reject(new Error("obsolete read"));
    else old.resolve(page("old result"));
    await settle();
    expect(useLogStore().selectedSha).toBe("new result");
    expect(mocks.scroll).not.toHaveBeenCalled();
  },
);

it.each(["flat", "tree"])(
  "does not move a %s go-to target back to the top when an old Apply ends",
  async (mode) => {
    mocks.mode = mode;
    mocks.backend.logQuery.mockResolvedValue(page("initial"));
    mountView();
    await settle();
    const old = deferred();
    mocks.backend.logQuery.mockReturnValueOnce(old.promise);
    await button("common.apply").trigger("click");
    mocks.backend.logQuery.mockResolvedValue({
      commits: [commit("top"), commit("target")],
      nextOffset: 2,
      truncated: false,
    });
    await field("goTo").setValue("target");
    await field("goTo").trigger("keydown", { key: "Enter" });
    await settle();
    expect(useLogStore().selectedSha).toBe("target");
    expect(mocks.scroll.mock.lastCall?.[1]).toBe("center");
    mocks.scroll.mockClear();
    old.resolve(page("old result"));
    await settle();
    expect(useLogStore().selectedSha).toBe("target");
    expect(mocks.scroll).not.toHaveBeenCalled();
  },
);

it("does not scroll after an explicit reload supersedes a pending Apply", async () => {
  mountView();
  await settle();
  const old = deferred();
  mocks.backend.logQuery.mockReturnValueOnce(old.promise);
  await button("common.apply").trigger("click");
  mocks.backend.logQuery.mockResolvedValue(page("refreshed"));
  await useLogStore().load();
  await settle();
  mocks.scroll.mockClear();
  old.resolve(page("obsolete"));
  await settle();
  expect(useLogStore().selectedSha).toBe("refreshed");
  expect(mocks.scroll).not.toHaveBeenCalled();
});

it.each(["flat", "tree"])(
  "rechecks query ownership after waiting for the %s layout",
  async (mode) => {
    mocks.mode = mode;
    mountView();
    await settle();
    mocks.backend.logQuery.mockResolvedValue({
      commits: [commit("top"), commit("target")],
      nextOffset: 2,
      truncated: false,
    });
    await button("common.apply").trigger("click");
    await flushPromises();
    expect(frames.size).toBeGreaterThan(0);
    await field("goTo").setValue("target");
    await field("goTo").trigger("keydown", { key: "Enter" });
    await flushPromises();
    mocks.scroll.mockClear();
    await settle();
    expect(useLogStore().selectedSha).toBe("target");
    expect(mocks.scroll).toHaveBeenCalledTimes(1);
    expect(mocks.scroll.mock.lastCall?.[1]).toBe("center");
  },
);

it.each(["path", "reopen", "repoId", "unmount"])(
  "does not scroll a pending Apply after %s invalidates the view",
  async (kind) => {
    mountView();
    await settle();
    const old = deferred();
    mocks.backend.logQuery.mockReturnValueOnce(old.promise).mockResolvedValue(page("replacement"));
    await button("common.apply").trigger("click");
    if (kind === "path") mocks.ws.repoPath = "B";
    else if (kind === "reopen") mocks.ws.generation++;
    else if (kind === "repoId") mocks.ws.repoId = "new-id";
    else {
      wrapper!.unmount();
      wrapper = undefined;
    }
    await settle();
    mocks.scroll.mockClear();
    old.resolve(page("old"));
    await settle();
    expect(mocks.scroll).not.toHaveBeenCalled();
    expect(useJobsStore().count).toBe(0);
  },
);

it.each(["flat", "tree"])("keeps a later %s row selection during layout waiting", async (mode) => {
  mocks.mode = mode;
  const rows = { commits: [commit("top"), commit("target")], nextOffset: 2, truncated: false };
  mocks.backend.logQuery.mockResolvedValue(rows);
  const view = mountView();
  await settle();
  const updated = structuredClone(rows);
  updated.commits[0]!.subject = "updated top";
  mocks.backend.logQuery.mockResolvedValue(updated);
  await button("common.apply").trigger("click");
  await flushPromises();
  expect(frames.size).toBeGreaterThan(0);
  const target = view.findAll('[role="option"]').find((row) => row.text().includes("target"))!;
  await target.trigger("click");
  mocks.scroll.mockClear();
  await settle();
  expect(useLogStore().selectedSha).toBe("target");
  expect(mocks.scroll).not.toHaveBeenCalled();
});

it.each(["flat", "tree"])(
  "still resets a current %s query after the layout is ready",
  async (mode) => {
    mocks.mode = mode;
    mountView();
    await settle();
    mocks.backend.logQuery.mockResolvedValue(page("matching"));
    await button("common.apply").trigger("click");
    await flushPromises();
    expect(mocks.scroll).not.toHaveBeenCalled();
    await settle();
    expect(mocks.scroll).toHaveBeenCalledExactlyOnceWith(0);
    expect(useLogStore().selectedSha).toBe("matching");
  },
);

it.each(
  ["flat", "tree"].flatMap((mode) =>
    ["single", "ctrl", "shift", "deselect"].map((gesture) => ({ mode, gesture })),
  ),
)(
  "keeps $mode $gesture input during a pending Apply without resetting the viewport",
  async ({ mode, gesture }) => {
    mocks.mode = mode;
    const rows = {
      commits: [commit("top"), commit("middle"), commit("target")],
      nextOffset: 3,
      truncated: false,
    };
    mocks.backend.logQuery.mockResolvedValue(rows);
    const view = mountView();
    await settle();
    const query = deferred();
    mocks.backend.logQuery.mockReturnValueOnce(query.promise);
    await button("common.apply").trigger("click");
    const sha = gesture === "deselect" ? "top" : "target";
    const row = view.findAll('[role="option"]').find((item) => item.text().includes(sha))!;
    await row.trigger("click", {
      ctrlKey: gesture === "ctrl" || gesture === "deselect",
      shiftKey: gesture === "shift",
    });
    await settle();
    const selected = [...useLogStore().selectedShas];
    const focus = useLogStore().selectedSha;
    mocks.scroll.mockClear();
    query.resolve(rows);
    await settle();
    expect(useLogStore().selectedShas).toEqual(selected);
    expect(useLogStore().selectedSha).toBe(focus);
    expect(view.findAll('[aria-selected="true"]')).toHaveLength(selected.length);
    expect(mocks.scroll).not.toHaveBeenCalled();
    expect(useJobsStore().count).toBe(0);
  },
);

it.each(
  ["flat", "tree"].flatMap((mode) =>
    ["focus", "anchor", "empty"].map((removed) => ({ mode, removed })),
  ),
)("preserves $mode choices through background removal of $removed", async ({ mode, removed }) => {
  mocks.mode = mode;
  const rows = {
    commits: ["top", "a", "b", "c", "d"].map(commit),
    nextOffset: 5,
    truncated: false,
  };
  mocks.backend.logQuery.mockResolvedValue(rows);
  const view = mountView();
  await settle();
  const selectRow = (sha: string) => view.get(`[role="option"][data-commit-sha="${sha}"]`);
  await selectRow("a").trigger("click");
  await settle();
  await selectRow(removed === "empty" ? "a" : "c").trigger("click", {
    ctrlKey: removed === "empty",
    shiftKey: removed !== "empty",
  });
  await settle();
  const shas =
    removed === "focus"
      ? ["top", "a", "b", "d"]
      : removed === "anchor"
        ? ["top", "b", "c", "d"]
        : ["top", "a", "b", "c", "d"];
  mocks.backend.logQuery.mockResolvedValue({
    ...rows,
    commits: shas.map(commit),
    nextOffset: shas.length,
  });
  mocks.scroll.mockClear();
  await useLogStore().load(true, true);
  await settle();
  const selected = removed === "focus" ? ["a", "b"] : removed === "anchor" ? ["b", "c"] : [];
  expect(useLogStore().selectedShas).toEqual(selected);
  expect(view.findAll('[aria-selected="true"]')).toHaveLength(selected.length);
  expect(mocks.scroll).not.toHaveBeenCalled();
  if (removed !== "empty") {
    await selectRow("d").trigger("click", { shiftKey: true });
    await settle();
    expect(useLogStore().selectedShas).toEqual(removed === "focus" ? ["a", "b", "d"] : ["c", "d"]);
  }
  expect(useJobsStore().count).toBe(0);
});

it("keeps overlapping query tasks separate and rejects the obsolete failure", async () => {
  const old = deferred();
  const current = deferred();
  mocks.backend.logQuery.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  const view = mountView();
  await settle();
  await field("search").setValue("new query");
  await button("common.apply").trigger("click");
  await settle();
  expect(useJobsStore().count).toBe(2);
  old.reject(new Error("obsolete failure"));
  await settle();
  expect(useJobsStore().count).toBe(1);
  expect(useLogStore().loading).toBe(true);
  expect(view.text()).not.toContain("obsolete failure");
  current.resolve(page("new result"));
  await settle();
  expect(useJobsStore().count).toBe(0);
  expect(useLogStore().selectedSha).toBe("new result");
});

it("retains the existing history and silent query queue during a failed background refresh", async () => {
  mocks.backend.logQuery.mockResolvedValueOnce(page("existing"));
  const view = mountView();
  await settle();
  const pending = deferred();
  mocks.backend.logQuery.mockReturnValueOnce(pending.promise);
  const refresh = useLogStore().load(true, true);
  await settle();
  expect(useJobsStore().count).toBe(0);
  expect(view.find('[role="status"]').exists()).toBe(false);
  pending.reject(new Error("refresh failed"));
  await refresh;
  await settle();
  expect(view.find('[role="alert"]').exists()).toBe(false);
  expect(view.get('[role="option"]').text()).toContain("existing");
  expect(mocks.toast).toHaveBeenCalledWith(
    expect.objectContaining({ description: "refresh failed" }),
  );
});

it.each([false, true])(
  "finishes the old repository task without replacing the new view (failure=%s)",
  async (failure) => {
    const old = deferred();
    mocks.backend.logQuery
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(page("repository B"));
    const view = mountView();
    await settle();
    mocks.ws.repoPath = "B";
    mocks.ws.repoId = "B";
    mocks.ws.generation++;
    await settle();
    expect(useLogStore().selectedSha).toBe("repository B");
    expect(useJobsStore().running).toEqual([
      expect.objectContaining({ title: "log.loadingHistory", message: "A" }),
    ]);
    if (failure) old.reject(new Error("old repository unavailable"));
    else old.resolve(page("repository A"));
    await settle();
    expect(useJobsStore().count).toBe(0);
    expect(view.find('[role="alert"]').exists()).toBe(false);
    expect(view.get('[role="option"]').text()).toContain("repository B");
  },
);

it("finishes the history task while keeping the actual details read visible", async () => {
  let finishDetails!: (files: []) => void;
  mocks.backend.logQuery.mockResolvedValueOnce(page("selected"));
  mocks.backend.logChangedFiles.mockReturnValueOnce(
    new Promise<[]>((resolve) => {
      finishDetails = resolve;
    }),
  );
  const view = mountView();
  await settle();
  expect(useLogStore().loading).toBe(false);
  expect(view.text()).not.toContain("log.loadingHistory");
  expect(useJobsStore().running).toEqual([
    expect.objectContaining({ title: "log.loadingDetails", message: "A" }),
  ]);
  finishDetails([]);
  await settle();
  expect(useJobsStore().count).toBe(0);
});

// Invoke actual handlers so their completion is observable independently of the backend.
it.each(
  ["applySearch", "clearSearch", "reloadFilters"].flatMap((action) =>
    ["unmount", "reopen"].map((kind) => ({ action, kind })),
  ),
)("releases $action on $kind while the actual query remains tracked", async ({ action, kind }) => {
  mountView();
  await settle();
  const pending = deferred(),
    log = useLogStore();
  mocks.backend.logQuery.mockReturnValue(pending.promise);
  mocks.scroll.mockClear();
  let finished = 0;
  const handler = (wrapper!.vm.$ as unknown as { setupState: Record<string, () => Promise<void>> })
    .setupState[action]!;
  const first = handler().then(() => finished++);
  const repeated = handler().then(() => finished++);
  await settle();
  const active = { finished, loading: log.loading, jobs: useJobsStore().count };
  if (kind === "unmount") {
    wrapper!.unmount();
    wrapper = undefined;
  } else mocks.ws.generation++;
  await settle();
  const early = { finished, loading: log.loading, jobs: useJobsStore().count };
  pending.resolve(page("result"));
  await Promise.all([first, repeated]);
  await settle();
  expect(active).toEqual({ finished: 0, loading: true, jobs: 1 });
  expect(early).toEqual({ finished: 2, loading: kind === "unmount", jobs: 1 });
  expect(log.commits.map((c) => c.sha)).toEqual(kind === "unmount" ? ["result"] : []);
  expect(mocks.scroll).not.toHaveBeenCalled();
  expect(useJobsStore().count).toBe(0);
});

it.each(
  ["selectCommit", "retryCommitDetails"].flatMap((action) =>
    ["unmount", "reopen"].map((kind) => ({ action, kind })),
  ),
)("releases $action on $kind without ending the actual detail task", async ({ action, kind }) => {
  mocks.backend.logQuery.mockResolvedValueOnce({
    commits: [commit("a"), commit("b")],
    nextOffset: 2,
    truncated: false,
  });
  mountView();
  await settle();
  const log = useLogStore();
  if (action === "retryCommitDetails") {
    mocks.backend.logCommitDetails.mockRejectedValueOnce(new Error("retry me"));
    await expect(log.select("b")).rejects.toThrow("retry me");
  }
  const pending = deferred<ReturnType<typeof commit>>();
  mocks.backend.logCommitDetails.mockReturnValueOnce(pending.promise);
  const handler = (
    wrapper!.vm.$ as unknown as { setupState: Record<string, (sha: string) => Promise<void>> }
  ).setupState[action]!;
  let finished = false;
  const request = handler("b").then(() => {
    finished = true;
  });
  await settle();
  const active = { finished, jobs: useJobsStore().count };
  if (kind === "unmount") {
    wrapper!.unmount();
    wrapper = undefined;
  } else mocks.ws.generation++;
  await settle();
  const early = { finished, jobs: useJobsStore().count };
  pending.reject(new Error("late detail failure"));
  await request;
  await settle();
  expect(active).toEqual({ finished: false, jobs: 1 });
  expect(early).toEqual({ finished: true, jobs: 1 });
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(useJobsStore().count).toBe(0);
});

const queryActions = ["common.apply", "log.clear", "log.refreshHistory"];
function expectProgress(active?: string) {
  for (const label of queryActions) {
    const control = button(label);
    expect(control.attributes("aria-busy"), label).toBe(String(active === label));
    expect(control.find(".animate-spin").exists(), label).toBe(active === label);
    expect(control.attributes("disabled")).toBeUndefined();
    if (active === label) expect(control.get(".animate-spin").classes()).toContain("motion-reduce:animate-none");
  }
}

it.each(queryActions)("keeps slow feedback on the initiating %s button and clears it on failure", async (action) => {
  mocks.backend.logQuery.mockResolvedValue(page("initial"));
  mountView();
  await settle();
  const pending = deferred();
  mocks.backend.logQuery.mockReturnValueOnce(pending.promise);
  await button(action).trigger("click");
  await settle();
  expectProgress(action);
  pending.reject(new Error("retry me"));
  await settle();
  expectProgress();
  expect(useJobsStore().count).toBe(0);
  await button(action).trigger("click");
  await settle();
  expectProgress();
  expect(useLogStore().error).toBeNull();
});

it.each(["flat", "tree"])("shares one read and one %s scroll across repeated toolbar requests", async (mode) => {
  mocks.mode = mode;
  mocks.backend.logQuery.mockResolvedValueOnce(page("initial"));
  mountView();
  await settle();
  const pending = deferred();
  mocks.backend.logQuery.mockClear().mockReturnValue(pending.promise);
  mocks.scroll.mockClear();
  for (let i = 0; i < 12; i++) await button("log.refreshHistory").trigger("click");
  expect(mocks.backend.logQuery).toHaveBeenCalledTimes(1);
  expect(useJobsStore().count).toBe(1);
  pending.resolve(page("new"));
  await settle();
  expect(mocks.scroll).toHaveBeenCalledTimes(1);
  expect(mocks.scroll).toHaveBeenCalledWith(0);
  expect(useJobsStore().count).toBe(0);
});

it("moves progress to a replacement query and ignores the old refresh result", async () => {
  const old = deferred(), latest = deferred();
  mocks.backend.logQuery.mockResolvedValueOnce(page("initial"))
    .mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
  mountView();
  await settle();
  await button("log.refreshHistory").trigger("click");
  expectProgress("log.refreshHistory");
  await field("search").setValue("latest");
  await field("search").trigger("keydown", { key: "Enter" });
  await settle();
  expectProgress("common.apply");
  old.resolve(page("obsolete"));
  await settle();
  expectProgress("common.apply");
  latest.resolve(page("latest"));
  await settle();
  expectProgress();
  expect(useLogStore().selectedSha).toBe("latest");
  expect(useJobsStore().count).toBe(0);
});

it("marks Back to latest while leaving the toolbar stable during the request", async () => {
  mocks.backend.logQuery.mockResolvedValue(page("initial"));
  mountView();
  await settle();
  useLogStore().startOffset = 500;
  await settle();
  const latest = button("log.backToLatest");
  const pending = deferred();
  mocks.backend.logQuery.mockReturnValueOnce(pending.promise);
  await latest.trigger("click");
  expectProgress();
  expect(latest.attributes("aria-busy")).toBe("true");
  expect(latest.get(".animate-spin").classes()).toContain("motion-reduce:animate-none");
  pending.resolve(page("recent"));
  await settle();
  expect(useLogStore().startOffset).toBe(0);
  expect(wrapper!.text()).not.toContain("log.backToLatest");
  expectProgress();
});

it("shares one completion when a different button requests the same history", async () => {
  mountView();
  await settle();
  const pending = deferred();
  mocks.backend.logQuery.mockClear().mockReturnValue(pending.promise);
  mocks.scroll.mockClear();
  for (const label of queryActions) {
    await button(label).trigger("click");
    expectProgress(label);
  }
  expect(mocks.backend.logQuery).toHaveBeenCalledTimes(1);
  pending.resolve(page("same"));
  await settle();
  expect(mocks.scroll).toHaveBeenCalledTimes(1);
  expectProgress();
});

it("releases refresh feedback on repository change and keeps the new action active", async () => {
  mountView();
  await settle();
  const old = deferred(), next = deferred();
  mocks.backend.logQuery.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
  await button("log.refreshHistory").trigger("click");
  expectProgress("log.refreshHistory");
  mocks.ws.generation++;
  await button("log.clear").trigger("click");
  old.reject(new Error("stale error"));
  await settle();
  expectProgress("log.clear");
  next.resolve(page("new"));
  await settle();
  expectProgress();
  expect(useLogStore().selectedSha).toBe("new");
  expect(useJobsStore().count).toBe(0);
});
