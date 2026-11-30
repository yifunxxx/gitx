import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { reactive } from "vue";
import DialogHost from "@/components/common/DialogHost.vue";
import ConfirmDialog from "@/components/common/ConfirmDialog.vue";
import { openDialog, useDialogStack } from "@/composables/useDialog";
import FileSearchDialog from "./FileSearchDialog.vue";

const m = vi.hoisted(() => ({
  backend: {
    fsStartContentSearch: vi.fn(),
    fsContentSearchPage: vi.fn(),
    fsSearchFiles: vi.fn(),
    fsCancelSearch: vi.fn(),
    fsReplaceContent: vi.fn(),
  },
  viewer: {} as any,
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m.backend }));
vi.mock("@/stores/workspaceStore", () => ({
  useWorkspaceStore: () => ({ folderPath: "C:/search", navigationToken: () => 1 }),
}));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => ({ settings: {} }) }));
vi.mock("@/stores/fileViewerStore", () => ({ useFileViewerStore: () => m.viewer }));
vi.mock("@/stores/conflictsStore", () => ({
  useConflictsStore: () => ({ busy: false, mergeTabs: [] }),
}));
vi.mock("@/stores/jobsStore", () => ({
  useJobsStore: () => ({ begin: vi.fn(), finished: vi.fn(), progress: vi.fn() }),
}));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

let host: VueWrapper;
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
  m.viewer = reactive({ tabs: [], fileMutationPending: false, affectedByFiles: () => [] });
  m.backend.fsStartContentSearch.mockResolvedValue(null);
  m.backend.fsCancelSearch.mockResolvedValue(null);
  m.backend.fsSearchFiles.mockResolvedValue({
    matches: [],
    scanned: 1,
    skipped: 0,
    truncated: false,
  });
  m.backend.fsContentSearchPage.mockResolvedValue({
    matches: [
      {
        path: "a.txt",
        line: 1,
        column: 1,
        preview: "draft",
        matchStart: 0,
        matchEnd: 5,
        replacementPreview: "replacement draft",
      },
    ],
    total: 1,
    files: 1,
    scanned: 1,
    skipped: 0,
    issues: [],
    done: true,
    error: null,
  });
  host = mount(DialogHost, { attachTo: document.body });
});
afterEach(() => {
  host.unmount();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function escape(target: EventTarget, init: KeyboardEventInit = {}, handled = false) {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
    ...init,
  });
  if (handled) event.preventDefault();
  target.dispatchEvent(event);
  return event;
}
async function search(mode = "replace") {
  const settled = vi.fn();
  void openDialog(FileSearchDialog, {
    content: mode !== "filename",
    replace: mode === "replace",
  }).then(settled);
  await flushPromises();
  const id = useDialogStack().value.at(-1)!.id;
  const query = host.get<HTMLInputElement>('input[type="search"]');
  await query.setValue("draft");
  if (mode === "replace")
    await host.get('input[aria-label="contentSearch.replacement"]').setValue("replacement draft");
  await vi.advanceTimersByTimeAsync(220);
  await flushPromises();
  return { id, query, settled };
}

it.each(["find", "replace", "filename"])(
  "keeps the %s search draft when Escape repeats after closing a child dialog",
  async (mode) => {
    const parent = await search(mode);
    const input =
      mode === "replace"
        ? host.get<HTMLInputElement>('input[aria-label="contentSearch.replacement"]')
        : parent.query;
    input.element.focus();
    const child = openDialog(ConfirmDialog, { title: "Nested", message: "Close this dialog" });
    await flushPromises();
    expect(useDialogStack().value).toHaveLength(2);
    escape(document.activeElement!);
    expect(await child).toBe(false);
    await flushPromises();
    expect(document.activeElement).toBe(input.element);
    escape(document.activeElement!, { repeat: true });
    await flushPromises();
    expect(useDialogStack().value.map((d) => d.id)).toEqual([parent.id]);
    expect(parent.settled).not.toHaveBeenCalled();
    expect(parent.query.element.value).toBe("draft");
    if (mode === "replace") expect(input.element.value).toBe("replacement draft");
    escape(document.activeElement!);
    await flushPromises();
    expect(parent.settled).toHaveBeenCalledExactlyOnceWith(null);
    expect(useDialogStack().value).toHaveLength(0);
  },
);

it.each([
  { name: "IME composition", init: { isComposing: true } },
  { name: "IME keyCode fallback", init: { keyCode: 229 } },
  { name: "handled Escape", init: {}, handled: true },
])("preserves replacement drafts during $name", async ({ init, handled }) => {
  const parent = await search();
  const input = host.get<HTMLInputElement>('input[aria-label="contentSearch.replacement"]');
  input.element.focus();
  escape(input.element, init, handled);
  await flushPromises();
  expect(useDialogStack().value.map((d) => d.id)).toEqual([parent.id]);
  expect(parent.settled).not.toHaveBeenCalled();
  expect(input.element.value).toBe("replacement draft");
  escape(input.element);
  await flushPromises();
  expect(parent.settled).toHaveBeenCalledExactlyOnceWith(null);
});

it("does not close when a held Escape continues after a pending write finishes", async () => {
  const parent = await search();
  let finish!: (value: any) => void;
  m.backend.fsReplaceContent.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const action = host.get(".search-button-primary");
  await action.trigger("click");
  (action.element as HTMLButtonElement).focus();
  await action.trigger("click");
  expect(m.viewer.fileMutationPending).toBe(true);
  expect(host.get('[role="dialog"]').element.contains(document.activeElement)).toBe(true);
  escape(document.activeElement!);
  await flushPromises();
  expect(parent.settled).not.toHaveBeenCalled();
  finish({ completed: ["a.txt"], failed: [] });
  await flushPromises();
  escape(document.activeElement!, { repeat: true });
  await flushPromises();
  expect(parent.settled).not.toHaveBeenCalled();
  expect(host.text()).toContain("contentSearch.replaced");
  expect(m.viewer.fileMutationPending).toBe(false);
  expect(m.backend.fsReplaceContent).toHaveBeenCalledOnce();
  escape(document.activeElement!);
  await flushPromises();
  expect(parent.settled).toHaveBeenCalledExactlyOnceWith(null);
});
