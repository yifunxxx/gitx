import { beforeEach, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { reactive, ref } from "vue";
import { useLogStore } from "@/stores/logStore";
import LogView from "./LogView.vue";

const mocks = vi.hoisted(() => ({
  backend: {
    logQuery: vi.fn(),
    logIndexStatus: vi.fn(),
    logIndexRebuild: vi.fn(),
    logCommitDetails: vi.fn(),
    logChangedFiles: vi.fn(),
  },
  ws: {} as { repoPath: string; repoId: string; isRepo: boolean; navigationToken: () => number },
  rewrite: { busy: false, repositoryToken: () => 1, drop: vi.fn(), extractChanges: vi.fn() },
  confirm: vi.fn(),
  prompt: vi.fn(),
  open: vi.fn(),
  saveSettings: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks.backend }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.ws }));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => ({ remotes: [] }) }));
vi.mock("@/stores/compareStore", () => ({ useCompareStore: () => ({ tabs: [] }) }));
vi.mock("@/stores/historyStore", () => ({ useHistoryStore: () => ({}) }));
vi.mock("@/stores/repoAtRevStore", () => ({ useRepoAtRevStore: () => ({}) }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({}) }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => ({}) }));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => mocks.rewrite }));
vi.mock("@/stores/settingsStore", () => ({
  useSettingsStore: () => ({
    settings: { git: { logListMode: "flat" } },
    emptySettings: () => ({ git: { logListMode: "flat" } }),
    save: mocks.saveSettings,
  }),
}));
vi.mock("@/composables/useConfirm", () => ({
  confirmDialog: mocks.confirm,
  promptDialog: mocks.prompt,
}));
vi.mock("@/composables/useDialog", () => ({ openDialog: mocks.open }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key, locale: ref("en") }) }));
vi.mock("@/composables/useToast", () => ({ toast: mocks.toast }));

beforeEach(() => {
  vi.resetAllMocks();
  setActivePinia(createPinia());
  mocks.ws = reactive({ repoPath: "A", repoId: "A", isRepo: true, navigationToken: () => 1 });
  mocks.backend.logQuery.mockResolvedValue({ commits: [], nextOffset: 0, truncated: false });
  mocks.backend.logIndexStatus.mockResolvedValue(null);
  mocks.backend.logCommitDetails.mockResolvedValue(null);
  mocks.backend.logChangedFiles.mockResolvedValue([]);
});

// Menu lifetime / drop / extract coverage lives in LogMenus.test.ts
// (context menus are opened via useLogContextMenus, not always-mounted buttons).

const mountView = () =>
  shallowMount(LogView, {
    global: {
      stubs: {
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        Tip: { template: "<span><slot /></span>" },
        Button: { template: "<button><slot /></button>" },
      },
    },
  });

const mountDetailsView = (attachTo?: HTMLElement) =>
  shallowMount(LogView, {
    attachTo,
    global: {
      stubs: {
        FileListModeButton: false,
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        Tip: { template: "<span><slot /></span>" },
        Button: { template: "<button><slot /></button>" },
        PathTreeList: { props: ["emptyText"], template: "<div>{{ emptyText }}</div>" },
      },
    },
  });
it("keeps the branch browser and inspector beside the history filters when a query is empty", async () => {
  const wrapper = mountView();
  try {
    await flushPromises();
    const layout = wrapper.get("[data-log-layout]");
    expect(Array.from(layout.element.children, (child) => child.getAttributeNames().find((attr) => attr.startsWith("data-log-")))).toEqual([
      "data-log-branches", "data-log-history", "data-log-inspector",
    ]);
    expect(wrapper.get("[data-log-history] [data-log-filter-bar] input").attributes("placeholder")).toBe("log.searchPlaceholder");
    expect(wrapper.get("[data-log-inspector]").text()).toContain("log.changedFiles");
  } finally {
    wrapper.unmount();
  }
});
it("keeps the file mode toggle busy for one save and allows retry after failure", async () => {
  const wrapper = mountDetailsView();
  try {
    await flushPromises();
    useLogStore().commits = [
      { ...commitDetails("a"), shortSha: "a", graph: { lane: 0, color: 0, edges: [] } },
    ];
    await flushPromises();
    const button = wrapper.get('button[aria-label="commitTw.listModeToggleTipTree"]');
    let reject!: (error: Error) => void;
    mocks.saveSettings.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await button.trigger("click");
    await button.trigger("click");
    expect(mocks.saveSettings).toHaveBeenCalledOnce();
    expect(button.attributes("aria-busy")).toBe("true");
    expect(button.attributes("aria-pressed")).toBe("true");
    reject(new Error("disk full"));
    await flushPromises();
    expect(mocks.toast).toHaveBeenCalledWith({ title: "settings.saveFailed", description: "disk full" });
    expect(button.attributes("aria-busy")).toBe("false");
    await button.trigger("click");
    await flushPromises();
    expect(mocks.saveSettings).toHaveBeenCalledTimes(2);
  } finally {
    wrapper.unmount();
  }
});

const commitDetails = (sha: string) => ({
  sha,
  subject: `Commit ${sha}`,
  parents: [],
  refs: [],
  body: "",
  author: "QA",
  authorEmail: "qa@example.invalid",
  authorTime: 1,
});

it("distinguishes pending details from a successful commit with no changed files", async () => {
  const wrapper = mountDetailsView();
  await flushPromises();
  useLogStore().commits = [
    { ...commitDetails("a"), shortSha: "a", graph: { lane: 0, color: 0, edges: [] } },
  ];
  let resolve!: (value: unknown) => void;
  mocks.backend.logCommitDetails.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const request = useLogStore().select("a");
  await flushPromises();
  expect(wrapper.get('[role="status"]').text()).toContain("log.loadingDetails");
  expect(wrapper.find('[aria-busy="true"]').exists()).toBe(true);
  expect(wrapper.text()).not.toContain("log.noChangedFiles");
  resolve(commitDetails("a"));
  await request;
  await flushPromises();
  expect(wrapper.find('[role="status"]').exists()).toBe(false);
  expect(wrapper.text()).toContain("log.noChangedFiles");
  expect(wrapper.text()).toContain("Commit a");
  wrapper.unmount();
});

it("keeps a readable error and retries without changing the selected range", async () => {
  const wrapper = mountDetailsView(document.body);
  await flushPromises();
  const log = useLogStore();
  log.commits = ["a", "b"].map((sha) => ({
    ...commitDetails(sha),
    shortSha: sha,
    graph: { lane: 0, color: 0, edges: [] },
  }));
  mocks.backend.logCommitDetails.mockImplementation(async ({ sha }) => commitDetails(sha));
  await log.select("a");
  mocks.backend.logChangedFiles.mockRejectedValueOnce(new Error("missing Git object"));
  await expect(log.select("b", false, true)).rejects.toThrow();
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toContain("missing Git object");
  expect(wrapper.text()).not.toContain("Commit a");
  expect(wrapper.text()).not.toContain("log.noChangedFiles");
  let finish!: (value: ReturnType<typeof commitDetails>) => void;
  mocks.backend.logCommitDetails.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const retry = wrapper.get<HTMLButtonElement>('[role="alert"] button');
  retry.element.focus();
  await retry.trigger("click");
  await flushPromises();
  expect(log.detailsLoading).toBe(true);
  expect(document.activeElement?.hasAttribute("data-log-details-pane")).toBe(true);
  const search = wrapper.get<HTMLInputElement>("input").element;
  search.focus();
  finish(commitDetails("b"));
  await flushPromises();
  expect(document.activeElement).toBe(search);
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  expect(wrapper.text()).toContain("Commit b");
  expect(log.selectedShas).toEqual(["a", "b"]);
  wrapper.unmount();
});

it("shows a pending index rebuild and enables retry after failure", async () => {
  const wrapper = mountView();
  await flushPromises();
  let reject!: (error: Error) => void;
  mocks.backend.logIndexRebuild.mockReturnValueOnce(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  const button = wrapper.findAll("button").find((item) => item.text() === "log.rebuildIndex")!;
  await button.trigger("click");
  expect(button.text()).toBe("log.rebuildingIndex");
  expect(button.attributes("disabled")).toBeDefined();
  expect(button.attributes("aria-busy")).toBe("true");
  reject(new Error("index unavailable"));
  await flushPromises();
  expect(button.text()).toBe("log.rebuildIndex");
  expect(button.attributes("disabled")).toBeUndefined();
  expect(button.attributes("aria-busy")).toBe("false");
  mocks.backend.logIndexRebuild.mockResolvedValueOnce({
    enabled: true,
    ready: true,
    progress: 1,
    commitCount: 9,
    message: "",
  });
  await button.trigger("click");
  await flushPromises();
  expect(mocks.backend.logIndexRebuild).toHaveBeenCalledTimes(2);
  expect(useLogStore().indexStatus?.commitCount).toBe(9);
  wrapper.unmount();
});

function logFields(wrapper: ReturnType<typeof mountView>) {
  return ["search", "user", "branch", "paths"].map(name => wrapper.get<HTMLInputElement>(`input[placeholder="log.${name}Placeholder"]`));
}

it("clears applied filters and stale drafts in the query sent by the Clear button", async () => {
  const wrapper = mountView();
  await flushPromises();
  const fields = logFields(wrapper);
  await fields[0]!.setValue("old message");
  await fields[1]!.setValue("old author");
  await fields[2]!.setValue("old branch");
  await fields[3]!.setValue("old/path");
  await wrapper
    .findAll("button")
    .find((b) => b.text() === "common.apply")!
    .trigger("click");
  await flushPromises();
  expect(useLogStore().filters.text).toBe("old message");
  await wrapper
    .findAll("button")
    .find((b) => b.text() === "log.clear")!
    .trigger("click");
  await flushPromises();
  expect(mocks.backend.logQuery.mock.lastCall![0].filters).toMatchObject({
    text: null,
    authors: [],
    revisions: [],
    paths: [],
    since: null,
  });
  for (const input of wrapper.findAll<HTMLInputElement>("input").slice(0, 4)) {
    expect(input.element.value).toBe("");
  }
  wrapper.unmount();
});

it("keeps other filter drafts when removing a chip and only sends them on Apply", async () => {
  const log = useLogStore();
  log.setAuthorFilter("applied author");
  const wrapper = mountDetailsView();
  await flushPromises();
  const fields = logFields(wrapper);
  await fields[0]!.setValue("new message");
  await fields[2]!.setValue("feature");
  await fields[3]!.setValue("path with spaces");
  await wrapper
    .findAll("button")
    .find((b) => b.text().includes("log.chipUser"))!
    .trigger("click");
  await flushPromises();
  expect(fields.slice(0, 4).map((field) => field.element.value)).toEqual([
    "new message",
    "",
    "feature",
    "path with spaces",
  ]);
  expect(mocks.backend.logQuery.mock.lastCall![0].filters).toMatchObject({
    text: null,
    authors: [],
    revisions: [],
    paths: [],
  });
  await fields[0]!.trigger("keydown.enter");
  await flushPromises();
  expect(mocks.backend.logQuery.mock.lastCall![0].filters).toMatchObject({
    text: "new message",
    authors: [],
    revisions: ["feature"],
    paths: ["path with spaces"],
  });
  wrapper.unmount();
});

it("discards unapplied drafts on Clear and on workspace change", async () => {
  const wrapper = mountView();
  await flushPromises();
  const fields = logFields(wrapper);
  for (const field of fields) await field.setValue("unapplied");
  await wrapper
    .findAll("button")
    .find((b) => b.text() === "log.clear")!
    .trigger("click");
  expect(fields.map((field) => field.element.value)).toEqual(["", "", "", ""]);
  for (const field of fields) await field.setValue("repository A");
  mocks.ws.repoPath = "B";
  await flushPromises();
  expect(fields.map((field) => field.element.value)).toEqual(["", "", "", ""]);
  wrapper.unmount();
});

it("retains individual filter arguments when editing another field", async () => {
  const log = useLogStore();
  const authors = ["Doe, Jane", "Li Wei"];
  const revisions = ["main", "topic"];
  const paths = ["src/core", "docs/Release Notes.md"];
  log.filters = { ...log.filters, authors, revisions, paths };
  const wrapper = mountView();
  await flushPromises();
  const fields = logFields(wrapper);
  await fields[0]!.setValue("fix");
  await fields[0]!.trigger("keydown.enter");
  await flushPromises();
  expect(mocks.backend.logQuery.mock.lastCall![0].filters).toMatchObject({
    text: "fix", authors, revisions, paths,
  });
  await fields[1]!.setValue("Doe, Jane");
  await fields[2]!.setValue("main");
  await fields[3]!.setValue(" docs/Release Notes.md ");
  await wrapper.findAll("button").find((b) => b.text() === "common.apply")!.trigger("click");
  await flushPromises();
  expect(mocks.backend.logQuery.mock.lastCall![0].filters).toMatchObject({
    text: "fix", authors: ["Doe, Jane"], revisions: ["main"], paths: ["docs/Release Notes.md"],
  });
  wrapper.unmount();
});

it("moves focus between filter chips and back to search after the last removal", async () => {
  const log = useLogStore();
  log.setTextFilter("fix");
  log.setAuthorFilter("QA");
  log.setPathsFilter(["README"]);
  const wrapper = mountDetailsView(document.body);
  try {
    await flushPromises();
    const chips = wrapper.findAll<HTMLButtonElement>("button").filter((b) => b.text().endsWith("×"));
    expect(chips).toHaveLength(3);
    const [message, author, path] = chips;
    author!.element.focus();
    await author!.trigger("click");
    expect(document.activeElement).toBe(path!.element);
    await path!.trigger("click");
    expect(document.activeElement).toBe(message!.element);
    await message!.trigger("click");
    expect(document.activeElement).toBe(wrapper.get("input").element);
  } finally {
    wrapper.unmount();
  }
});

it("restores filter controls on remount and reflects the selected date preset", async () => {
  const log = useLogStore();
  log.setTextFilter("saved filter");
  log.setDatePreset("7d");
  const wrapper = mountView();
  await flushPromises();
  expect(wrapper.get<HTMLInputElement>("input").element.value).toBe("saved filter");
  expect(wrapper.findComponent({ name: "Select" }).props("modelValue")).toBe("7d");
  log.clearAllFilters();
  await flushPromises();
  expect(wrapper.findComponent({ name: "Select" }).props("modelValue")).toBe("all");
  wrapper.unmount();
});

it("keeps a wide graph separate from text and reveals a selected node after manual panning", async () => {
  const log = useLogStore();
  vi.spyOn(log, "load").mockResolvedValue();
  const row = (sha: string, parents: string[]) => ({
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
  log.commits = [
    ...Array.from({ length: 40 }, (_, i) => row(`branch-${i}`, [`root-${i}`])),
    row("root-0", []),
  ];
  log.selectedSha = "branch-0";
  const wrapper = shallowMount(LogView, {
    global: {
      stubs: {
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        Tip: { template: "<span><slot /></span>" },
      },
    },
  });
  await flushPromises();
  const slider = wrapper.get<HTMLInputElement>('input[type="range"]');
  expect(Number(slider.attributes("max"))).toBeGreaterThan(200);
  await slider.setValue("250");
  expect(slider.element.value).toBe("250");
  // Both commits have the same lane. Changing the selected SHA must still
  // restore that node after the user panned the graph away from it.
  const unrelated = log.commits[20]!;
  const originalSha = unrelated.sha;
  const readSha = vi.fn(() => originalSha);
  Object.defineProperty(unrelated, "sha", { configurable: true, get: readSha });
  log.selectedSha = "root-0";
  await flushPromises();
  expect(slider.element.value).toBe("5");
  expect(readSha).not.toHaveBeenCalled();
  wrapper.unmount();
});

it("handles Ctrl toggles, Shift ranges and right-clicks through actual commit rows", async () => {
  const log = useLogStore();
  vi.spyOn(log, "load").mockResolvedValue();
  log.commits = ["a", "b", "c", "d"].map((sha) => ({
    sha,
    shortSha: sha,
    parents: [],
    refs: [],
    subject: sha,
    author: "QA",
    authorEmail: "qa@example.invalid",
    authorTime: 1,
    graph: { lane: 0, color: 0, edges: [] },
  }));
  const wrapper = shallowMount(LogView, {
    global: {
      stubs: {
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        Tip: { template: "<span><slot /></span>" },
        VirtualList: {
          props: ["items"],
          template:
            '<div><slot v-for="(item, index) in items" :item="item" :index="index" /></div>',
        },
      },
    },
  });
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await flushPromises();
  const rows = wrapper.findAll('[role="option"]');
  expect(rows).toHaveLength(4);
  await rows[0]!.trigger("click");
  await rows[2]!.trigger("click", { ctrlKey: true });
  expect(log.selectedShas).toEqual(["a", "c"]);
  expect(rows[0]!.attributes("aria-selected")).toBe("true");
  expect(rows[1]!.attributes("aria-selected")).toBe("false");
  await rows[0]!.trigger("contextmenu");
  expect(log.selectedShas).toEqual(["a", "c"]);
  await rows[2]!.trigger("click", { ctrlKey: true });
  expect(log.selectedShas).toEqual(["a"]);
  await rows[3]!.trigger("click", { shiftKey: true });
  expect(log.selectedShas).toEqual(["a", "b", "c", "d"]);
  await rows[0]!.trigger("click");
  await rows[2]!.trigger("contextmenu");
  expect(log.selectedShas).toEqual(["c"]);
  wrapper.unmount();
});
