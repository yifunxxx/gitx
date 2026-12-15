import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { reactive, ref } from "vue";
import { useLogStore } from "@/stores/logStore";
import { useCompareStore } from "@/stores/compareStore";
import LogView from "./LogView.vue";

const m = vi.hoisted(() => ({
  ws: {} as any,
  layout: {} as any,
  settings: {} as any,
  diffRefs: vi.fn(),
  diffCombined: vi.fn(),
  logCommitDetails: vi.fn(),
  logChangedFiles: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => m.layout }));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => m.settings }));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => ({ remotes: [] }) }));
vi.mock("@/stores/historyStore", () => ({ useHistoryStore: () => ({}) }));
vi.mock("@/stores/repoAtRevStore", () => ({ useRepoAtRevStore: () => ({}) }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({}) }));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => ({ busy: false }) }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (k: string) => k } } }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (k: string) => k, locale: ref("en") }) }));

function deferred() {
  let resolve!: (value: any) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<any>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const commit = (sha: string, parents: string[] = []) => ({
  sha,
  shortSha: sha,
  parents,
  refs: [],
  subject: sha,
  author: "QA",
  authorEmail: "qa@example.invalid",
  authorTime: 1,
  graph: { lane: 0, color: 0, edges: [] },
});
const files = (left = "b", right = "a") => ({ left, right, files: [] });
const combined = (left = "a", right = "b") => ({ left, right, files: [] });
let pinia: ReturnType<typeof createPinia>;
let wrapper: ReturnType<typeof shallowMount>;
beforeEach(async () => {
  vi.resetAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
  m.ws = reactive({
    repoPath: "A",
    repoId: "A",
    isRepo: true,
    generation: 0,
    navigationToken() {
      return this.generation;
    },
  });
  m.layout = reactive({ bottomMaximized: true, activeEditorKind: "log" });
  m.settings = reactive({ settings: { git: { logListMode: "flat" } } });
  m.diffRefs.mockImplementation(async ({ left, right }) => files(left, right));
  m.diffCombined.mockImplementation(async ({ left, right }) => combined(left, right));
  m.logCommitDetails.mockImplementation(async ({ sha }) => ({ ...commit(sha), body: "" }));
  m.logChangedFiles.mockResolvedValue([]);
  const log = useLogStore();
  vi.spyOn(log, "load").mockResolvedValue();
  log.commits = [commit("a", ["b"]), commit("b", ["root"]), commit("root")];
  await log.select("a");
  wrapper = shallowMount(LogView, {
    global: {
      stubs: {
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        VirtualList: {
          props: ["items"],
          template: '<div><slot v-for="(item,index) in items" :item="item" :index="index" /></div>',
        },
        ContextMenuSurface: {
          props: ["open"],
          template: '<div v-if="open" role="menu"><slot /></div>',
        },
        Tip: { template: "<span><slot /></span>" },
        Button: { template: "<button><slot /></button>" },
      },
    },
  });
  await flushPromises();
});
afterEach(() => {
  wrapper.unmount();
  disposePinia(pinia);
});
async function open(entry = "dblclick", index = 0) {
  const row = wrapper.findAll('[role="option"]')[index]!;
  if (entry === "menu") {
    await row.trigger("contextmenu", { clientX: 100, clientY: 100 });
    await wrapper
      .findAll('[role="menuitem"]')
      .find((b) => b.text() === "history.showAllChanges")!
      .trigger("click");
  } else await row.trigger(entry, { key: "Enter" });
  await flushPromises();
}

it.each(["files", "combined"])(
  "coalesces all Log entry points during the %s phase",
  async (phase) => {
    const response = deferred();
    if (phase === "files") m.diffRefs.mockReturnValue(response.promise);
    else m.diffCombined.mockReturnValue(response.promise);
    await open();
    const store = useCompareStore(),
      tab = store.tabs[0]!;
    expect(tab[phase === "files" ? "loading" : "combinedLoading"]).toBe(true);
    m.layout.activeEditorKind = "history";
    await open("keydown");
    await open("menu");
    await open();
    expect(store.tabs).toHaveLength(1);
    expect(m.layout.activeEditorKind).toBe("compare");
    expect(m.diffRefs).toHaveBeenCalledTimes(1);
    expect(m.diffCombined).toHaveBeenCalledTimes(phase === "files" ? 0 : 1);
    response.resolve(phase === "files" ? files() : combined());
    await flushPromises();
    expect(m.diffCombined).toHaveBeenCalledTimes(1);
    expect(tab.combined).toEqual(combined());
    expect(tab.loading || tab.combinedLoading).toBe(false);
  },
);

it.each(["files", "combined"])("allows retry after a %s failure", async (phase) => {
  const response = deferred();
  const backend = phase === "files" ? m.diffRefs : m.diffCombined;
  backend.mockReturnValueOnce(response.promise);
  await open();
  const tab = useCompareStore().tabs[0]!;
  response.reject(new Error("read failed"));
  await flushPromises();
  expect(tab.error).toBe("read failed");
  expect(tab.loading || tab.combinedLoading).toBe(false);
  await open("keydown");
  expect(tab.error).toBeNull();
  expect(tab.combined).toEqual(combined());
});

it.each(["files", "combined"])(
  "allows closing and reopening during the %s phase",
  async (phase) => {
    const response = deferred();
    (phase === "files" ? m.diffRefs : m.diffCombined).mockReturnValueOnce(response.promise);
    await open();
    const store = useCompareStore(),
      old = store.tabs[0]!;
    store.closeTab(old.id);
    await open("menu");
    const replacement = store.tabs[0]!;
    expect(replacement).not.toBe(old);
    expect(replacement.combined).toEqual(combined());
    response.resolve(phase === "files" ? files() : { files: ["stale"] });
    await flushPromises();
    expect(replacement.combined).toEqual(combined());
  },
);

it.each(["files", "combined"])(
  "keeps explicit refresh and swap meaningful during %s loading",
  async (phase) => {
    const response = deferred();
    (phase === "files" ? m.diffRefs : m.diffCombined).mockReturnValueOnce(response.promise);
    await open();
    const store = useCompareStore(),
      tab = store.tabs[0]!;
    await store.reload(tab);
    await open("keydown");
    expect(m.diffRefs).toHaveBeenCalledTimes(3);
    expect(tab.combined).toEqual(combined());
    await store.swap(tab.id);
    expect([tab.left, tab.right]).toEqual(["a", "b"]);
    await open("menu");
    expect([tab.left, tab.right]).toEqual(["b", "a"]);
    response.resolve(phase === "files" ? files() : { files: ["stale"] });
    await flushPromises();
    expect(tab.combined).toEqual(combined());
  },
);

it("allows other commits and root commits while one comparison is pending", async () => {
  const response = deferred();
  m.diffRefs.mockReturnValueOnce(response.promise);
  await open();
  await open("keydown", 1);
  await open("menu", 2);
  const store = useCompareStore();
  expect(store.tabs).toHaveLength(3);
  expect(store.tabs[1]!.combined).toEqual(combined("b", "root"));
  expect(store.tabs[2]!.combined).toEqual(combined("root", "EMPTY"));
  const active = store.activeId;
  response.resolve(files());
  await flushPromises();
  expect(store.activeId).toBe(active);
  expect(store.tabs[0]!.combined).toEqual(combined());
});

it.each(["navigation", "identity", "same-path", "unmount"])(
  "does not continue a pending opening after %s",
  async (change) => {
    const response = deferred();
    m.diffRefs.mockReturnValueOnce(response.promise);
    await open();
    if (change === "navigation") {
      m.ws.repoPath = "B";
      m.ws.repoPath = "A";
    } else if (change === "identity") m.ws.repoId = "new-A";
    else if (change === "same-path") ++m.ws.generation;
    else wrapper.unmount();
    response.resolve(files());
    await flushPromises();
    expect(m.diffCombined).not.toHaveBeenCalled();
  },
);

it.each(["flat", "tree"])(
  "shows progress only on the matching %s row through both phases",
  async (mode) => {
    m.settings.settings.git.logListMode = mode;
    await new Promise((resolve) => setTimeout(resolve, 30));
    await flushPromises();
    const list = deferred(),
      diff = deferred();
    m.diffRefs.mockReturnValueOnce(list.promise);
    m.diffCombined.mockReturnValueOnce(diff.promise);
    const row = () => wrapper.get('[data-commit-sha="a"]');
    await open();
    expect(row().attributes("aria-busy")).toBe("true");
    expect(row().attributes("aria-description")).toContain("log.openingChanges");
    const message = row().get("[data-log-subject]").element.parentElement!;
    const progress = row().get('[title="log.openingChanges"]');
    expect(message.classList.contains("relative")).toBe(true);
    expect(progress.classes()).toEqual(
      expect.arrayContaining(["absolute", "animate-spin", "motion-reduce:animate-none"]),
    );
    expect(progress.attributes("aria-hidden")).toBe("true");
    expect(wrapper.get('[data-commit-sha="b"]').attributes("aria-busy")).toBe("false");
    await useLogStore().select("b");
    await flushPromises();
    expect(row().attributes("aria-busy")).toBe("true");
    list.resolve(files());
    await flushPromises();
    expect(row().attributes("aria-busy")).toBe("true");
    diff.resolve(combined());
    await flushPromises();
    expect(row().attributes("aria-busy")).toBe("false");
    expect(row().attributes("aria-description")).not.toContain("log.openingChanges");
    expect(row().find('[title="log.openingChanges"]').exists()).toBe(false);
    expect(row().get("[data-log-subject]").element.parentElement).toBe(message);
  },
);
