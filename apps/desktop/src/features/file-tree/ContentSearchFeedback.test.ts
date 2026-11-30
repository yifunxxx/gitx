import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import en from "@/i18n/locales/en.json";
import zh from "@/i18n/locales/zh-CN.json";
import ContentSearchDialog from "./ContentSearchDialog.vue";

const m = vi.hoisted(() => ({
  backend: {
    fsStartContentSearch: vi.fn(),
    fsContentSearchPage: vi.fn(),
    fsCancelSearch: vi.fn(),
    fsStopContentSearch: vi.fn(),
    fsReplaceContent: vi.fn(),
  },
  progress: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m.backend }));
vi.mock("@/stores/workspaceStore", () => ({
  useWorkspaceStore: () => ({ folderPath: "C:/project", navigationToken: () => 1 }),
}));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => ({ settings: {} }) }));
vi.mock("@/stores/fileViewerStore", () => ({
  useFileViewerStore: () => ({ tabs: [], affectedByFiles: () => [] }),
}));
vi.mock("@/stores/conflictsStore", () => ({
  useConflictsStore: () => ({ busy: false, mergeTabs: [] }),
}));
vi.mock("@/stores/jobsStore", () => ({
  useJobsStore: () => ({ begin: () => "search-job", finished: vi.fn(), progress: m.progress }),
}));
vi.mock("@/composables/useDialog", () => ({
  useDialogState: () => ({ value: { id: 1 } }),
  closeDialog: vi.fn(),
}));

let wrapper: VueWrapper;
const response = (extra = {}) => ({
  matches: [
    {
      path: "a.txt",
      line: 1,
      column: 1,
      preview: "hit",
      matchStart: 0,
      matchEnd: 3,
      replacementPreview: "new",
    },
  ],
  total: 201,
  files: 1,
  scanned: 1,
  skipped: 0,
  issues: [],
  done: true,
  error: null,
  ...extra,
});
function render(locale = "en") {
  wrapper = mount(ContentSearchDialog, {
    props: { replace: true },
    attachTo: document.body,
    global: { plugins: [createI18n({ legacy: false, locale, messages: { en, "zh-CN": zh } })] },
  });
}
const action = () => wrapper.get(".search-button-primary");
const button = (label: string) => wrapper.findAll("button").find((b) => b.text() === label)!;
async function settle() {
  await vi.advanceTimersByTimeAsync(220);
  await flushPromises();
}
async function search() {
  await wrapper.get("[data-search-query]").setValue("hit");
  await settle();
}
async function replace() {
  await action().trigger("click");
  await action().trigger("click");
  await flushPromises();
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  m.backend.fsStartContentSearch.mockResolvedValue(null);
  m.backend.fsCancelSearch.mockResolvedValue(null);
  m.backend.fsStopContentSearch.mockResolvedValue(true);
  m.backend.fsContentSearchPage.mockResolvedValue(response());
  m.backend.fsReplaceContent.mockResolvedValue({ completed: ["a.txt"], failed: [] });
});
afterEach(() => {
  wrapper?.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(["success", "partial", "failed"])(
  "retains the %s replacement outcome through preview, paging and retry until a new search",
  async (outcome) => {
    const failed = outcome === "success" ? [] : ["b.txt: write failed"];
    m.backend.fsReplaceContent.mockResolvedValue({
      completed: outcome === "failed" ? [] : ["a.txt"],
      failed,
    });
    render();
    await search();
    await replace();
    const notice = wrapper.get(".search-notice").text();
    const assertOutcome = () => {
      expect(wrapper.get(".search-notice").text()).toBe(notice);
      expect(wrapper.text()).not.toContain("Search stopped");
      expect(action().attributes("disabled")).toBeDefined();
      expect(wrapper.get(".search-result-row input").attributes("disabled")).toBeDefined();
      if (failed.length) expect(wrapper.get('[role="alert"]').text()).toContain(failed[0]);
    };
    await wrapper.get('input[aria-label="Replace with (empty deletes matches)"]').setValue("next");
    await settle();
    assertOutcome();
    await wrapper.get('button[aria-label="Next page"]').trigger("click");
    await flushPromises();
    assertOutcome();
    expect(wrapper.get(".search-pagination").text()).toContain("Page 2 of 2");
    m.backend.fsContentSearchPage.mockRejectedValueOnce(new Error("preview unavailable"));
    await wrapper.get('input[aria-label="Replace with (empty deletes matches)"]').setValue("again");
    await settle();
    assertOutcome();
    expect(wrapper.get('[role="alert"]').text()).toContain("preview unavailable");
    await button("Retry").trigger("click");
    await flushPromises();
    assertOutcome();
    expect(wrapper.text()).not.toContain("preview unavailable");
    await action().trigger("click");
    expect(m.backend.fsReplaceContent).toHaveBeenCalledOnce();
    expect(m.backend.fsStartContentSearch).toHaveBeenCalledOnce();
    await button("Search again").trigger("click");
    await settle();
    expect(wrapper.find(".search-notice").exists()).toBe(false);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(action().attributes("disabled")).toBeUndefined();
    expect(wrapper.get(".search-result-row input").attributes("disabled")).toBeUndefined();
    await replace();
    expect(m.backend.fsReplaceContent).toHaveBeenCalledTimes(2);
  },
);

it("keeps an actual stop distinct from replacement completion when editing previews", async () => {
  m.backend.fsContentSearchPage.mockResolvedValue(response({ done: false }));
  render();
  await search();
  m.backend.fsContentSearchPage.mockResolvedValue(response());
  await wrapper.get(".search-results-heading button").trigger("click");
  await flushPromises();
  await wrapper.get('input[aria-label="Replace with (empty deletes matches)"]').setValue("next");
  await settle();
  expect(wrapper.get(".search-notice").text()).toBe(en.contentSearch.stopped);
  expect(action().attributes("disabled")).toBeDefined();
  expect(m.backend.fsReplaceContent).not.toHaveBeenCalled();
});

it.each([0, 1, 2])(
  "renders English search and selection quantities for %i using real messages",
  async (count) => {
    const file = count === 1 ? "file" : "files";
    const match = count === 1 ? "match" : "matches";
    m.backend.fsContentSearchPage.mockResolvedValue(
      response({ total: count, files: count, scanned: count }),
    );
    m.backend.fsReplaceContent.mockResolvedValue({
      completed: Array(count).fill("a.txt"),
      failed: [],
    });
    render();
    await search();
    const summary = `${count} ${match} · ${count} ${file} · ${count} ${file} scanned`;
    expect(wrapper.get(".search-result-summary").text()).toBe(summary);
    expect(m.progress).toHaveBeenLastCalledWith("search-job", { message: summary });
    expect(wrapper.get(".search-selection strong").text()).toBe(`${count} ${file} selected`);
    expect(action().text()).toBe(`Replace in ${count} ${file}…`);
    if (!count) {
      expect(action().attributes("disabled")).toBeDefined();
      return;
    }
    await action().trigger("click");
    expect(wrapper.get(".search-confirmation strong").text()).toBe(
      `Write changes to ${count} ${file}?`,
    );
    await action().trigger("click");
    await flushPromises();
    expect(wrapper.get(".search-notice").text()).toBe(
      `Replaced ${count} ${file}. Search again to see updated results.`,
    );
  },
);

it.each([
  ["en", "2 matches · 1 file · 3 files scanned", "1 file selected"],
  ["zh-CN", "2 处匹配 · 1 个文件 · 已扫描 3 个文件", "已选择 1 个文件"],
])("formats each count independently in %s", async (locale, summary, selection) => {
  m.backend.fsContentSearchPage.mockResolvedValue(response({ total: 2, files: 1, scanned: 3 }));
  render(locale);
  await search();
  expect(wrapper.get(".search-result-summary").text()).toBe(summary);
  expect(wrapper.get(".search-selection strong").text()).toBe(selection);
});
