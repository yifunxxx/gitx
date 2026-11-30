import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mount, flushPromises, type VueWrapper } from "@vue/test-utils";
import { reactive } from "vue";
import FileSearchDialog from "./FileSearchDialog.vue";
const mocks = vi.hoisted(() => ({
  workspace: {} as any,
  settings: {} as any,
  fsSearchFiles: vi.fn(),
  fsCancelSearch: vi.fn(),
  fsStartContentSearch: vi.fn(),
  fsContentSearchPage: vi.fn(),
  open: vi.fn(),
  close: vi.fn(),
  tabs: [] as any[],
  dialog: null as any,
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks }));
vi.mock("@/stores/jobsStore", () => ({
  useJobsStore: () => ({ begin: vi.fn(() => "search"), finished: vi.fn(), progress: vi.fn() }),
}));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => mocks.settings }));
vi.mock("@/stores/fileViewerStore", () => ({
  useFileViewerStore: () => ({ open: mocks.open, tabs: mocks.tabs, activeId: "result" }),
}));
vi.mock("@/stores/conflictsStore", () => ({
  useConflictsStore: () => ({ busy: false, mergeTabs: [] }),
}));
vi.mock("@/composables/useDialog", () => ({
  closeDialog: mocks.close,
  useDialogState: () => mocks.dialog,
}));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
let wrapper: VueWrapper;
const response = (path: string) => ({
  matches: [{ path, score: 0 }],
  scanned: 20,
  skipped: 0,
  truncated: false,
});
const deferred = () => {
  let resolve!: (value: any) => void;
  const promise = new Promise((yes) => {
    resolve = yes;
  });
  return { resolve, promise };
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  mocks.tabs = [];
  mocks.dialog = { value: { id: 8 } };
  mocks.close.mockImplementation(() => {
    mocks.dialog.value = null;
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  mocks.workspace = reactive({
    folderPath: "C:/plain",
    token: 1,
    navigationToken() {
      return this.token;
    },
  });
  mocks.settings = reactive({
    settings: { showHiddenInFileTree: false, showIgnoredInFileTree: true },
  });
  mocks.fsCancelSearch.mockResolvedValue(null);
  mocks.fsStartContentSearch.mockResolvedValue(null);
  mocks.fsSearchFiles.mockResolvedValue(response("nested/file.txt"));
  wrapper = mount(FileSearchDialog, { attachTo: document.body });
});
afterEach(() => {
  wrapper.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function query(value: string) {
  await wrapper.get('input[type="search"]').setValue(value);
  await vi.advanceTimersByTimeAsync(180);
  await flushPromises();
}

it("keeps keyboard focus after stopping filename search removes its focused button", async () => {
  const pending = deferred();
  mocks.fsSearchFiles.mockReturnValueOnce(pending.promise);
  await query("file");
  const stop = wrapper.findAll("button").find((b) => b.text() === "common.cancel")!;
  (stop.element as HTMLButtonElement).focus();
  await stop.trigger("click");
  expect(document.activeElement).toBe(wrapper.get('input[type="search"]').element);
  document.activeElement!.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  expect(mocks.close).toHaveBeenCalledWith(null, 8);
  pending.resolve(response("late.txt"));
  await flushPromises();
});
it("keeps keyboard focus when filename retry removes its focused button", async () => {
  mocks.fsSearchFiles.mockRejectedValueOnce(new Error("failed"));
  await query("file");
  const retry = wrapper.findAll("button").find((b) => b.text() === "empty.retry")!;
  (retry.element as HTMLButtonElement).focus();
  await retry.trigger("click");
  expect(document.activeElement).toBe(wrapper.get('input[type="search"]').element);
  document.activeElement!.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  expect(mocks.close).toHaveBeenCalledWith(null, 8);
});

it("searches unopened workspace paths and opens the selected result with Enter", async () => {
  await query("nfl");
  expect(mocks.fsSearchFiles).toHaveBeenCalledWith(
    expect.objectContaining({
      folderPath: "C:/plain",
      query: "nfl",
      showHidden: false,
      showIgnored: true,
    }),
  );
  expect(wrapper.text()).toContain("nested/file.txt");
  await wrapper.get("input").trigger("keydown", { key: "Enter" });
  await flushPromises();
  expect(mocks.open).toHaveBeenCalledWith("nested/file.txt", { folderPath: "C:/plain" });
  expect(mocks.close).toHaveBeenCalledWith(null, 8);
});

it("cancels the previous request and ignores its delayed completion", async () => {
  const old = deferred();
  mocks.fsSearchFiles.mockReturnValueOnce(old.promise);
  await query("old");
  await query("new");
  old.resolve(response("old.txt"));
  await flushPromises();
  expect(wrapper.text()).toContain("nested/file.txt");
  expect(wrapper.text()).not.toContain("old.txt");
  expect(mocks.fsCancelSearch).toHaveBeenCalledTimes(2);
});

it("shows scan limits and errors without claiming no matches", async () => {
  mocks.fsSearchFiles.mockResolvedValueOnce({ ...response("file"), truncated: true, skipped: 2 });
  await query("file");
  expect(wrapper.text()).toContain("fileSearch.limited");
  expect(wrapper.text()).toContain("fileSearch.skipped");
  mocks.fsSearchFiles.mockRejectedValueOnce(new Error("folder unavailable"));
  await query("other");
  expect(wrapper.get('[role="alert"]').text()).toContain("folder unavailable");
  expect(wrapper.text()).not.toContain("fileSearch.empty");
});

it("closes on workspace navigation and cancels on disposal", async () => {
  const pending = deferred();
  mocks.fsSearchFiles.mockReturnValueOnce(pending.promise);
  await query("file");
  mocks.workspace.token++;
  await flushPromises();
  expect(mocks.close).toHaveBeenCalledWith(null, 8);
  wrapper.unmount();
  pending.resolve(response("stale"));
  await flushPromises();
  expect(mocks.fsCancelSearch).toHaveBeenCalledTimes(2);
});

it("changing visibility cancels and reruns the search with the new settings", async () => {
  await query("file");
  mocks.settings.settings.showHiddenInFileTree = true;
  await vi.advanceTimersByTimeAsync(180);
  await flushPromises();
  expect(mocks.fsSearchFiles.mock.lastCall?.[0].showHidden).toBe(true);
});
it("searches saved content with case preference and navigates to its line and column", async () => {
  wrapper.unmount();
  wrapper = mount(FileSearchDialog, { props: { content: true }, attachTo: document.body });
  mocks.fsContentSearchPage.mockResolvedValue({
    ...response("deep/a.txt"),
    done: true,
    total: 1,
    files: 1,
    issues: [],
    error: null,
    matches: [
      {
        path: "deep/a.txt",
        line: 22,
        column: 5,
        preview: "a matching line",
        matchStart: 2,
        matchEnd: 10,
        replacementPreview: "",
      },
    ],
  });
  await wrapper.get('input[type="checkbox"]').setValue(true);
  await query("matching");
  await vi.advanceTimersByTimeAsync(40);
  await flushPromises();
  expect(mocks.fsStartContentSearch.mock.lastCall?.[0]).toMatchObject({
    caseSensitive: true,
  });
  expect(wrapper.get('[role="option"]').attributes("aria-label")).toBe("deep/a.txt:22:5");
  expect(wrapper.get(".search-result-path").text()).toBe("deep/a.txt");
  expect(wrapper.get(".search-result-position").text()).toBe("22:5");
  expect(wrapper.text()).toContain("a matching line");
  const openedTab = { id: "result", reveal: undefined as any };
  mocks.tabs.push(openedTab);
  await wrapper.get('input[type="search"]').trigger("keydown", { key: "Enter" });
  await flushPromises();
  expect(mocks.open).toHaveBeenCalledWith("deep/a.txt", {
    folderPath: "C:/plain",
    line: 22,
    column: 5,
  });
  expect(openedTab.reveal).toEqual({ line: 22, column: 5 });
});
it("seeds both file search and global content search from active selection", async () => {
  wrapper.unmount();
  const field = document.createElement("input");
  field.value = "prefix targetToken suffix";
  document.body.append(field);
  field.focus();
  field.setSelectionRange(7, 18);

  wrapper = mount(FileSearchDialog, { props: { content: true }, attachTo: document.body });
  await flushPromises();
  expect(wrapper.get<HTMLInputElement>('input[type="search"]').element.value).toBe("targetToken");
  await vi.advanceTimersByTimeAsync(220);
  await flushPromises();
  expect(mocks.fsStartContentSearch.mock.lastCall?.[0]).toMatchObject({
    query: "targetToken",
  });

  wrapper.unmount();
  field.focus();
  field.setSelectionRange(7, 18);
  wrapper = mount(FileSearchDialog, { attachTo: document.body });
  await flushPromises();
  expect(wrapper.get<HTMLInputElement>('input[type="search"]').element.value).toBe("targetToken");
  field.remove();
});
