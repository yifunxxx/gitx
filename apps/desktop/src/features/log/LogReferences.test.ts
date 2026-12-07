import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick, reactive, ref } from "vue";
import { useLogStore } from "@/stores/logStore";
import LogView from "./LogView.vue";

const mocks = vi.hoisted(() => ({
  backend: {
    logLocate: vi.fn(),
    logQuery: vi.fn(),
    logIndexStatus: vi.fn(),
    logCommitDetails: vi.fn(),
    logChangedFiles: vi.fn(),
  },
  ws: {} as any,
  settings: {} as any,
  scroll: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks.backend }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.ws }));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => ({ remotes: [] }) }));
vi.mock("@/stores/compareStore", () => ({ useCompareStore: () => ({ tabs: [] }) }));
vi.mock("@/stores/historyStore", () => ({ useHistoryStore: () => ({}) }));
vi.mock("@/stores/repoAtRevStore", () => ({ useRepoAtRevStore: () => ({}) }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({}) }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => ({}) }));
vi.mock("@/stores/rewriteStore", () => ({
  useRewriteStore: () => ({ busy: false, repositoryToken: () => 1 }),
}));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => mocks.settings }));
vi.mock("@/composables/useConfirm", () => ({ confirmDialog: vi.fn(), promptDialog: vi.fn() }));
vi.mock("@/composables/useDialog", () => ({ openDialog: vi.fn() }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key, locale: ref("en") }) }));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn() }));

const commit = (sha: string, parents: string[] = [], refs: string[] = []) => ({
  sha,
  shortSha: sha,
  parents,
  refs,
  subject: `subject-${sha}`,
  author: "QA",
  authorEmail: "qa@example.invalid",
  authorTime: 1,
  graph: { lane: 0, color: 0, edges: [] },
});
const original = () => [
  commit("a", ["b"], ["main"]),
  commit("c", ["root"], ["feature"]),
  commit("b", ["root"]),
  commit("root"),
];
let wrapper: ReturnType<typeof shallowMount>;
let nextFrameId = 0;
let frames: Map<number, FrameRequestCallback>;

async function renderFrame() {
  await nextTick();
  const callbacks = [...frames.values()];
  frames.clear();
  callbacks.forEach((callback) => callback(0));
  await flushPromises();
}

beforeEach(async () => {
  vi.clearAllMocks();
  frames = new Map();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++nextFrameId, callback);
    return nextFrameId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  setActivePinia(createPinia());
  mocks.ws = reactive({ repoPath: "A", repoId: "A", isRepo: true, navigationToken: () => 1 });
  mocks.settings = reactive({ settings: { git: { logListMode: "tree" } }, save: vi.fn() });
  mocks.backend.logIndexStatus.mockResolvedValue(null);
  mocks.backend.logCommitDetails.mockImplementation(async ({ sha }) => commit(sha));
  mocks.backend.logChangedFiles.mockResolvedValue([]);
  const log = useLogStore();
  vi.spyOn(log, "load").mockResolvedValue();
  log.commits = original();
  await log.select("a");
  wrapper = shallowMount(LogView, {
    global: {
      stubs: {
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        Tip: { template: "<span><slot /></span>" },
        Button: { template: "<button><slot /></button>" },
        VirtualList: {
          props: ["items"],
          methods: { scrollToIndex: mocks.scroll },
          template:
            '<div><slot v-for="(item, index) in items" :item="item" :index="index" /></div>',
        },
      },
    },
  });
  await flushPromises();
  await renderFrame();
});
afterEach(() => {
  wrapper.unmount();
  vi.unstubAllGlobals();
});

const names = [
  "HEAD -> feature/a-very-long-name",
  "tag: release/v1",
  "origin/feature/a-very-long-name",
  "feature/中文",
  "tag: release/v2",
];
async function show(mode: string, refs = names) {
  const log = useLogStore();
  log.commits = [commit("a", ["root"], refs), commit("root")];
  mocks.settings.settings.git.logListMode = mode;
  await renderFrame();
  return wrapper.get('[data-commit-sha="a"]');
}

it.each(["flat", "tree"])(
  "identifies omitted compact references and exposes complete names in %s",
  async (mode) => {
    const row = await show(mode);
    expect(row.get("[data-log-ref-count]").text()).toBe("+4");
    expect(row.get("[data-log-refs]").attributes("title")).toBe(names.join("\n"));
    expect(row.get("[data-log-refs]").text()).toContain(names[0]);
    expect(row.get("[data-log-refs]").text()).not.toContain(names[1]);
    expect(row.get("[data-log-subject]").attributes("title")).toBe("subject-a");
  },
);

it.each(["flat", "tree"])(
  "shows expanded reference names and all detail references in %s",
  async (mode) => {
    const row = await show(mode);
    useLogStore().compactRefs = false;
    await renderFrame();
    for (const name of names) expect(row.get("[data-log-refs]").text()).toContain(name);
    expect(row.find("[data-log-ref-count]").exists()).toBe(false);
    const details = wrapper.get("[data-log-detail-refs]");
    for (const name of names) expect(details.text()).toContain(name);
  },
);

it.each(["flat", "tree"])(
  "hides row tags before counting while preserving the complete detail list in %s",
  async (mode) => {
    const row = await show(mode);
    useLogStore().showTagNames = false;
    await renderFrame();
    expect(row.get("[data-log-ref-count]").text()).toBe("+2");
    expect(row.get("[data-log-refs]").attributes("title")).toBe(
      names.filter((n) => !n.startsWith("tag:")).join("\n"),
    );
    expect(wrapper.get("[data-log-detail-refs]").text()).toContain("tag: release/v2");
    useLogStore().compactRefs = false;
    await renderFrame();
    expect(row.get("[data-log-refs]").text()).not.toContain("tag:");
  },
);

it.each(["flat", "tree"])(
  "updates reused row and detail names after a same-SHA reference refresh in %s",
  async (mode) => {
    await show(mode);
    const log = useLogStore();
    log.commits = [commit("a", ["root"], ["feature/renamed"]), commit("root")];
    await renderFrame();
    const row = wrapper.get('[data-commit-sha="a"]');
    expect(row.get("[data-log-refs]").attributes("title")).toBe("feature/renamed");
    expect(row.find("[data-log-ref-count]").exists()).toBe(false);
    expect(wrapper.get("[data-log-detail-refs]").text()).toBe("feature/renamed");
  },
);

it.each(["flat", "tree"])(
  "removes reference controls for unreferenced and tag-hidden commits in %s",
  async (mode) => {
    let row = await show(mode, ["tag: only"]);
    useLogStore().showTagNames = false;
    await renderFrame();
    expect(row.find("[data-log-refs]").exists()).toBe(false);
    await useLogStore().select("root");
    await renderFrame();
    expect(wrapper.find("[data-log-detail-refs]").exists()).toBe(false);
  },
);

it.each(["flat", "tree"])(
  "keeps reference text inert and uses the commit row for selection in %s",
  async (mode) => {
    const row = await show(mode, ["feature/<script>", "origin/a&b"]);
    expect(row.find("script").exists()).toBe(false);
    expect(row.get("[data-log-refs]").attributes("title")).toBe("feature/<script>\norigin/a&b");
    expect(row.findAll("button, a, [tabindex]")).toHaveLength(0);
    await useLogStore().select("root");
    await row.get("[data-log-refs]").trigger("click");
    await flushPromises();
    expect(useLogStore().selectedSha).toBe("a");
  },
);

it.each(["flat", "tree"])(
  "keeps row reference and subject snapshots together before layout in %s",
  async (mode) => {
    await show(mode);
    const log = useLogStore();
    log.commits = [
      { ...commit("a", ["root"], ["replacement"]), subject: "Replacement subject" },
      commit("root"),
    ];
    await nextTick();
    const row = wrapper.get('[data-commit-sha="a"]');
    expect(row.get("[data-log-refs]").attributes("title")).toBe(names.join("\n"));
    expect(row.get("[data-log-subject]").text()).toBe("subject-a");
    await renderFrame();
    expect(row.get("[data-log-refs]").text()).toBe("replacement");
    expect(row.get("[data-log-subject]").text()).toBe("Replacement subject");
  },
);

it.each(["flat", "tree"])("keeps many expanded references in one row label in %s", async (mode) => {
  const refs = Array.from({ length: 1000 }, (_, i) => `tag: version-${i}`);
  const row = await show(mode, refs);
  expect(row.get("[data-log-ref-count]").text()).toBe("+999");
  useLogStore().compactRefs = false;
  await renderFrame();
  const group = row.get("[data-log-refs]");
  expect(group.text()).toContain("tag: version-999");
  expect(group.attributes("title")).toBe(refs.join("\n"));
  expect(group.element.children).toHaveLength(1);
});

it.each(["flat", "tree"])(
  "withholds detail references when details no longer match the selection in %s",
  async (mode) => {
    await show(mode);
    useLogStore().selectedSha = "root";
    await nextTick();
    expect(wrapper.find("[data-log-detail-refs]").exists()).toBe(false);
  },
);
