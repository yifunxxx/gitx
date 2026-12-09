import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { reactive } from "vue";
import CompareView from "./CompareView.vue";
import { useCompareStore } from "@/stores/compareStore";
import { i18n } from "@/i18n";

const m = vi.hoisted(() => ({ ws: {} as any, diffRefs: vi.fn(), diffCombined: vi.fn() }));
vi.mock("@/lib/backend", () => ({ getBackend: () => m }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => ({}) }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({}) }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
let pinia: ReturnType<typeof createPinia>;
enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.resetAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
  m.ws = reactive({ repoPath: "repo", repoId: "repo", isRepo: true, navigationToken: () => 0 });
  m.diffRefs.mockResolvedValue({ left: "a", right: "b", files: [] });
});
afterEach(() => disposePinia(pinia));
function view(tabId: string) {
  return mount(CompareView, {
    props: { tabId },
    global: {
      plugins: [pinia, i18n],
      stubs: {
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        PathTreeList: true,
        VirtualList: true,
        ViewportDiff: true,
      },
    },
  });
}

it("disables combined read until the comparison revisions are loaded", async () => {
  const response = deferred<any>();
  m.diffRefs.mockReturnValueOnce(response.promise);
  const store = useCompareStore();
  const pending = store.compareVersions("a", "b");
  const wrapper = view(store.tabs[0]!.id);
  expect(wrapper.get('[role="status"]').text()).toBe(i18n.global.t("common.loading"));
  const button = () => wrapper.findAll("button").find((b) => b.text().includes("Combined Diff"))!;
  expect(button().attributes("disabled")).toBeDefined();
  await button().trigger("click");
  expect(m.diffCombined).not.toHaveBeenCalled();
  response.resolve({ left: "a", right: "b", files: [] });
  await pending;
  await flushPromises();
  expect(button().attributes("disabled")).toBeUndefined();
});

it("shows combined progress, blocks repeated clicks and recovers after an error", async () => {
  const store = useCompareStore();
  const tab = (await store.compareVersions("a", "b"))!;
  const wrapper = view(tab.id);
  const button = () => wrapper.findAll("button").find((b) => b.text().includes("Combined Diff"))!;
  const response = deferred<any>();
  m.diffCombined.mockReturnValueOnce(response.promise);
  await button().trigger("click");
  await button().trigger("click");
  expect(m.diffCombined).toHaveBeenCalledTimes(1);
  expect(button().attributes("disabled")).toBeDefined();
  expect(button().attributes("aria-busy")).toBe("true");
  expect(wrapper.get('[role="status"]').text()).toBe("Loading combined diff…");
  response.reject(new Error("file unavailable"));
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toBe("file unavailable");
  expect(button().attributes("disabled")).toBeUndefined();
  expect(button().attributes("aria-busy")).toBe("false");
  expect(wrapper.find('[role="status"]').exists()).toBe(false);
  m.diffCombined.mockResolvedValueOnce({ left: "b", right: "a", files: [] });
  await button().trigger("click");
  await flushPromises();
  expect(wrapper.text()).not.toContain("file unavailable");
  expect(m.diffCombined).toHaveBeenCalledTimes(2);
  expect(button().attributes("disabled")).toBeUndefined();
});

it("explains skipped oversized text without treating a rename as oversized", async () => {
  const store = useCompareStore();
  const tab = (await store.compareVersions("a", "b"))!;
  const wrapper = view(tab.id);
  m.diffCombined.mockResolvedValueOnce({
    left: "b",
    right: "a",
    files: [
      { path: "large.txt", status: "M", origPath: null, binary: false, tooLarge: true, hunks: [] },
      {
        path: "renamed.txt",
        status: "R",
        origPath: "old.txt",
        binary: false,
        tooLarge: false,
        hunks: [],
      },
    ],
  });
  await store.showCombined(tab);
  await flushPromises();
  const rows = wrapper.get("[data-diff-scrollport]").element.children;
  expect(rows[0]?.textContent).toContain(i18n.global.t("diff.tooLarge"));
  expect(rows[1]?.textContent).not.toContain(i18n.global.t("diff.tooLarge"));
});

it.each([50, 51])(
  "indicates when the combined preview omits files from a %i-file change",
  async (total) => {
    const store = useCompareStore();
    const files = Array.from({ length: total }, (_, i) => ({
      path: `file-${i}.txt`,
      status: "A",
      origPath: null,
    }));
    m.diffRefs.mockResolvedValueOnce({ left: "a", right: "b", files });
    const tab = (await store.compareVersions("a", "b"))!;
    const wrapper = view(tab.id);
    m.diffCombined.mockResolvedValueOnce({
      left: "b",
      right: "a",
      totalFiles: total,
      files: files.slice(0, 50).map((file) => ({ ...file, hunks: [], binary: false })),
    });
    await store.showCombined(tab);
    await flushPromises();
    const notice = wrapper.find('[data-diff-scrollport] [role="status"]');
    expect(notice.exists()).toBe(total > 50);
    if (total > 50) expect(notice.text()).toContain("50 of 51");
    expect(tab.files).toHaveLength(total);
  },
);

it("requires a successful file-list retry after a failed swap before opening combined diff", async () => {
  const store = useCompareStore();
  m.diffRefs.mockResolvedValueOnce({
    left: "a",
    right: "b",
    files: [{ path: "old.txt", status: "A", origPath: null }],
  });
  const tab = (await store.compareVersions("a", "b"))!;
  const wrapper = view(tab.id);
  const button = (label: string) =>
    wrapper.findAll("button").find((b) => b.text().includes(label))!;
  m.diffRefs.mockRejectedValueOnce(new Error("file list unavailable"));
  await button("Swap").trigger("click");
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toBe("file list unavailable");
  expect(button("Combined Diff").attributes("disabled")).toBeDefined();
  await store.showCombined(tab);
  expect(m.diffCombined).not.toHaveBeenCalled();
  expect(wrapper.get('[role="alert"]').text()).toBe("file list unavailable");

  m.diffRefs.mockResolvedValueOnce({
    left: "b",
    right: "a",
    files: [{ path: "current.txt", status: "D", origPath: null }],
  });
  await button("Refresh").trigger("click");
  await flushPromises();
  expect(tab.files.map((file) => file.path)).toEqual(["current.txt"]);
  expect(button("Combined Diff").attributes("disabled")).toBeUndefined();
  m.diffCombined.mockResolvedValueOnce({
    left: "a",
    right: "b",
    totalFiles: 0,
    files: [],
  });
  await button("Combined Diff").trigger("click");
  await flushPromises();
  expect(m.diffCombined).toHaveBeenCalledExactlyOnceWith({
    repoId: "repo",
    path: "repo",
    left: "a",
    right: "b",
    limit: 50,
  });
});
