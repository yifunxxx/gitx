import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { shallowMount, flushPromises } from "@vue/test-utils";
import BranchesPane from "./BranchesPane.vue";

const mocks = vi.hoisted(() => ({
  branches: {
    filteredLocal: [{ name: "main", fullName: "refs/heads/main", isHead: true, isFavorite: false }],
    filteredRemote: [],
    filteredTags: [],
    refresh: vi.fn(),
    toggleFavorite: vi.fn(),
    checkout: vi.fn(),
  },
  log: { filters: { revisions: [] }, setRevisions: vi.fn(), applyFilters: vi.fn(), load: vi.fn() },
  toast: vi.fn(),
}));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => mocks.branches }));
vi.mock("@/stores/logStore", () => ({ useLogStore: () => mocks.log }));
vi.mock("@/stores/workspaceStore", () => ({
  useWorkspaceStore: () => ({ repoPath: "A", repoId: "A", isRepo: true, navigationToken: () => 0 }),
}));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => ({}) }));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => ({ refresh: vi.fn() }) }));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => ({}) }));
vi.mock("@/stores/syncStore", () => ({ useSyncStore: () => ({}) }));
vi.mock("@/actions", () => ({ runAction: vi.fn() }));
vi.mock("@/composables/useToast", () => ({ toast: mocks.toast }));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

function mountPane() {
  return shallowMount(BranchesPane, { global: { stubs: { VirtualList: false } } });
}

it("shows the HEAD row and categorized collapsible branch groups", async () => {
  const wrapper = mountPane();
  wrapper.get('button[aria-label="branches.head"]');
  const localGroup = wrapper.get('[data-branch-group="section:local"]');
  expect(localGroup.attributes("aria-expanded")).toBe("true");
  await localGroup.trigger("click");
  await flushPromises();
  expect(wrapper.find('button[aria-label="branches.toggleFavorite"]').exists()).toBe(false);
  expect(wrapper.find('[data-branch-group="section:local"]').attributes("aria-expanded")).toBe("false");
  wrapper.unmount();
});

it("filters the log to HEAD when its row is clicked", async () => {
  const wrapper = mountPane();
  await wrapper.get('button[aria-label="branches.head"]').trigger("click");
  await flushPromises();
  expect(mocks.log.setRevisions).toHaveBeenCalledWith(["HEAD"]);
  expect(mocks.log.applyFilters).toHaveBeenCalled();
  wrapper.unmount();
});

it("keeps favorite clicks separate from branch selection and checkout", async () => {
  const wrapper = mountPane();
  const favorite = wrapper.get('button[aria-label="branches.toggleFavorite"]');
  expect(wrapper.find("button button").exists()).toBe(false);
  await favorite.trigger("click");
  await favorite.trigger("dblclick");
  expect(mocks.branches.toggleFavorite).toHaveBeenCalledTimes(1);
  expect(mocks.log.setRevisions).not.toHaveBeenCalled();
  expect(mocks.branches.checkout).not.toHaveBeenCalled();
  const branch = wrapper.findAll("button").find((b) => b.text().includes("main"))!;
  await branch.trigger("click");
  expect(mocks.log.setRevisions).toHaveBeenCalledWith(["refs/heads/main"]);
  await branch.trigger("dblclick");
  await flushPromises();
  expect(mocks.branches.checkout).toHaveBeenCalledWith(mocks.branches.filteredLocal[0]);
  wrapper.unmount();
});

it("does not show a successful checkout toast after a multi-root failure", async () => {
  mocks.branches.checkout.mockResolvedValueOnce(false);
  const wrapper = mountPane();
  await wrapper
    .findAll("button")
    .find((button) => button.text().includes("main"))!
    .trigger("dblclick");
  await flushPromises();
  expect(mocks.toast).not.toHaveBeenCalled();
  wrapper.unmount();
});
