import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { nextTick, reactive } from "vue";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import GlobalSearchPalette from "./GlobalSearchPalette.vue";

const mocks = vi.hoisted(() => ({
  layout: {} as any,
  workspace: {} as any,
  fileViewer: {} as any,
  diffs: {} as any,
  changes: {} as any,
  log: {} as any,
}));

vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => mocks.layout }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/stores/fileViewerStore", () => ({ useFileViewerStore: () => mocks.fileViewer }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => mocks.diffs }));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => mocks.changes }));
vi.mock("@/stores/logStore", () => ({ useLogStore: () => mocks.log }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (k: string) => k }) }));

enableAutoUnmount(afterEach);

beforeEach(() => {
  mocks.layout = reactive({
    globalSearchOpen: false,
    activeEditorKind: "file",
    bottomOpen: false,
    activeBottomTab: "console",
  });
  mocks.workspace = reactive({ repoPath: "/repo", isRepo: true });
  mocks.fileViewer = reactive({
    tabs: [
      { id: "file:src/main.ts", path: "src/main.ts", text: "const alpha = 1;\nconsole.log(alpha);\n" },
    ],
    open: vi.fn(),
    openAt: vi.fn(),
  });
  mocks.diffs = reactive({
    tabs: [
      {
        id: "diff:src/util.ts",
        path: "src/util.ts",
        result: { rightText: "export function alphaHelper() {}\n", leftText: "" },
      },
    ],
    activeId: null,
  });
  mocks.changes = reactive({
    staged: [{ path: "src/alphaConfig.ts" }],
    unstaged: [],
    unversioned: [],
  });
  mocks.log = reactive({
    setTextFilter: vi.fn(),
  });
});

describe("GlobalSearchPalette", () => {
  it("seeds query from the active CodeMirror selection and jumps to matching file line", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const cm = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: "const alpha = 1;",
        selection: EditorSelection.range(6, 11),
      }),
    });
    cm.focus();

    const wrapper = mount(GlobalSearchPalette, { attachTo: document.body });
    mocks.layout.globalSearchOpen = true;
    await nextTick();
    await nextTick();

    const input = wrapper.get<HTMLInputElement>("[data-global-search-input]");
    expect(input.element.value).toBe("alpha");

    const hits = wrapper.findAll("button[data-global-hit]");
    // 2 hits in src/main.ts + 1 hit in diff src/util.ts + 1 changed file path + 1 search-in-log
    expect(hits.length).toBeGreaterThanOrEqual(4);

    await hits[0]!.trigger("click");
    expect(mocks.layout.globalSearchOpen).toBe(false);
    expect(mocks.fileViewer.openAt).toHaveBeenCalledWith("src/main.ts", 1, 6, 5);

    cm.destroy();
    host.remove();
  });

  it("can forward the query directly to Git Log search", async () => {
    const wrapper = mount(GlobalSearchPalette, { attachTo: document.body });
    mocks.layout.globalSearchOpen = true;
    await nextTick();
    await nextTick();

    await wrapper.get("[data-global-search-input]").setValue("alpha");
    await wrapper.get("[data-global-search-log]").trigger("click");

    expect(mocks.layout.globalSearchOpen).toBe(false);
    expect(mocks.layout.bottomOpen).toBe(true);
    expect(mocks.layout.activeBottomTab).toBe("log");
    expect(mocks.log.setTextFilter).toHaveBeenCalledWith("alpha");
  });
});
