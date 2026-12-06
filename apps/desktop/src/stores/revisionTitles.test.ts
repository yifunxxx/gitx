import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { computed, reactive } from "vue";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { i18n } from "@/i18n";
import { useHistoryStore } from "./historyStore";
import { useRepoAtRevStore } from "./repoAtRevStore";
import { useCompareStore } from "./compareStore";
import { useDiffStore } from "./diffStore";
import CompareView from "@/features/compare/CompareView.vue";
import RepoAtRevisionView from "@/features/history/RepoAtRevisionView.vue";

const m = vi.hoisted(() => ({
  ws: {} as any,
  layout: {} as any,
  fileHistory: vi.fn(),
  treeList: vi.fn(),
  revisionResolve: vi.fn(),
  diffRefs: vi.fn(),
  diffFileAt: vi.fn(),
  logQuery: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m }));
vi.mock("./workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("./layoutStore", () => ({ useLayoutStore: () => m.layout }));
vi.mock("./changesStore", () => ({ useChangesStore: () => ({}) }));
enableAutoUnmount(afterEach);
let pinia: ReturnType<typeof createPinia>;
const left = "refs/heads/feature/shared-prefix/left";
const right = "refs/heads/feature/shared-prefix/right";
beforeEach(() => {
  vi.resetAllMocks();
  m.revisionResolve.mockImplementation(async ({ rev }) => rev);
  pinia = createPinia();
  setActivePinia(pinia);
  i18n.global.locale.value = "zh-CN";
  m.ws = reactive({
    repoPath: "fixture",
    repoId: "fixture",
    isRepo: true,
    navigationToken: () => 1,
  });
  m.layout = reactive({ activeEditorKind: "welcome", bottomOpen: false, bottomMaximized: false });
  m.fileHistory.mockResolvedValue({ commits: [], truncated: false, nextOffset: 0 });
  m.treeList.mockResolvedValue([]);
  m.diffRefs.mockImplementation(async ({ left, right }) => ({ left, right, files: [] }));
  m.logQuery.mockResolvedValue({ commits: [] });
  m.diffFileAt.mockResolvedValue({ hunks: [], binary: false, tooLarge: false });
});
afterEach(() => {
  disposePinia(pinia);
  i18n.global.locale.value = "en";
});
const viewOptions = {
  global: {
    plugins: [i18n],
    stubs: {
      Splitpanes: { template: "<div><slot /></div>" },
      Pane: { template: "<div><slot /></div>" },
      PathTreeList: true,
    },
  },
};

it("updates existing history and repository titles when language changes without reopening or reading", async () => {
  const h = useHistoryStore(),
    r = useRepoAtRevStore();
  await h.openFileHistory("src/中文.txt");
  await r.open(left);
  const history = h.tabs[0]!,
    repo = r.tabs[0]!;
  const titles = computed(() => [history.title, repo.title]);
  expect(titles.value).toEqual(["历史：中文.txt", `修订版仓库：${left}`]);
  i18n.global.locale.value = "en";
  expect(titles.value).toEqual(["History: 中文.txt", `Repository at ${left}`]);
  expect(h.tabs[0]).toBe(history);
  expect(r.tabs[0]).toBe(repo);
  expect(m.fileHistory).toHaveBeenCalledTimes(1);
  expect(m.treeList).toHaveBeenCalledTimes(1);
});

it.each(["commits", "refs", "local"] as const)(
  "keeps the %s title aligned with swapped request targets and locale",
  async (mode) => {
    const s = useCompareStore();
    if (mode === "refs") await s.compareRefs(left, right);
    else if (mode === "local") await s.compareWithLocal(left);
    else await s.compareVersions(left, right);
    const tab = s.tabs[0]!;
    const target = mode === "local" ? "WORKTREE" : right;
    const title = computed(() => tab.title);
    expect(title.value).toBe(`比较 ${left} → ${mode === "local" ? "本地" : target}`);
    await s.swap(tab.id);
    expect(title.value).toBe(`比较 ${mode === "local" ? "本地" : target} → ${left}`);
    expect(m.diffRefs).toHaveBeenLastCalledWith(
      expect.objectContaining({ left: target, right: left }),
    );
    i18n.global.locale.value = "en";
    expect(title.value).toBe(`Compare ${mode === "local" ? "Local" : target} → ${left}`);
    expect(m.diffRefs).toHaveBeenCalledTimes(2);
    expect(s.tabs[0]).toBe(tab);
  },
);

it("preserves distinct named revisions in repository and file diff titles after loading", async () => {
  const s = useRepoAtRevStore(),
    d = useDiffStore();
  await s.open(left);
  await s.open(right);
  expect(s.tabs.map((tab) => tab.title)).toEqual([`修订版仓库：${left}`, `修订版仓库：${right}`]);
  await d.openRevDiff("src/code.ts", left, right);
  const tab = d.tabs[0]!;
  expect(tab.title).toBe(`code.ts (${left}…${right})`);
  await d.reloadTab(tab.id);
  expect(d.tabs[0]!.title).toBe(tab.title);
  expect(m.diffFileAt).toHaveBeenLastCalledWith(
    expect.objectContaining({ leftRev: left, rightRev: right }),
  );
});

it("keeps full named revisions in the repository header while abbreviating object IDs", async () => {
  const s = useRepoAtRevStore();
  await s.open(left);
  const view = mount(RepoAtRevisionView, { props: { tabId: s.tabs[0]!.id }, ...viewOptions });
  expect(view.get(`[title="${left}"]`).text()).toBe(left);
  const sha = "0123456789abcdef0123456789abcdef01234567";
  await s.open(sha);
  await view.setProps({ tabId: s.tabs[1]!.id });
  expect(s.tabs[1]!.title).toBe("修订版仓库：0123456");
  expect(view.get(`[title="${sha}"]`).text()).toBe(sha.slice(0, 12));
});

it("renders translated comparison controls and updates the visible direction on swap", async () => {
  const s = useCompareStore();
  await s.compareRefs(left, right);
  const view = mount(CompareView, { props: { tabId: s.tabs[0]!.id }, ...viewOptions });
  const swap = view.findAll("button").find((button) => button.text() === "交换方向");
  expect(swap).toBeDefined();
  await swap!.trigger("click");
  await flushPromises();
  expect(view.text()).toContain(`比较 ${right} → ${left}`);
  expect(view.text()).toContain("显示合并差异");
  expect(view.text()).not.toContain("No unique commits");
  i18n.global.locale.value = "en";
  await flushPromises();
  expect(view.text()).toContain("Swap");
  expect(view.text()).toContain(`Compare ${right} → ${left}`);
});

it("changes an existing English comparison title after swapping without reopening", async () => {
  i18n.global.locale.value = "en";
  const s = useCompareStore();
  await s.compareRefs(left, right);
  const tab = s.tabs[0]!;
  const before = tab.title;
  await s.swap(tab.id);
  expect(tab.title).not.toBe(before);
  expect(tab.title.indexOf(right)).toBeLessThan(tab.title.indexOf(left));
});

it("keeps both complete named endpoints in a file diff title", async () => {
  const s = useDiffStore();
  await s.openRevDiff("code.ts", left, right);
  expect(s.tabs[0]!.title).toContain(left);
  expect(s.tabs[0]!.title).toContain(right);
});

it("abbreviates SHA-1 and SHA-256 objects but keeps revision expressions", async () => {
  const s = useRepoAtRevStore();
  const sha1 = "a".repeat(40),
    sha256 = "b".repeat(64),
    expression = "feature/long-name~2";
  await s.open(sha1);
  await s.open(sha256);
  await s.open(expression);
  expect(s.tabs.map((tab) => tab.title)).toEqual([
    "修订版仓库：aaaaaaa",
    "修订版仓库：bbbbbbb",
    `修订版仓库：${expression}`,
  ]);
});
