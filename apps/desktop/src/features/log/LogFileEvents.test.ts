import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick, reactive, ref } from "vue";
import PathTreeList from "@/components/files/PathTreeList.vue";
import { useLogStore } from "@/stores/logStore";
import LogView from "./LogView.vue";

const m = vi.hoisted(() => ({
  ws: {} as any,
  backend: { logCommitDetails: vi.fn(), logChangedFiles: vi.fn() },
  compare: {
    compareVersions: vi.fn(),
    compareWithLocal: vi.fn(),
    showCombined: vi.fn(),
    tabs: [] as any[],
  },
  rewrite: {
    busy: false,
    cherryPick: vi.fn(),
    revert: vi.fn(),
    drop: vi.fn(),
    uncommit: vi.fn(),
    extractChanges: vi.fn(),
  },
  layout: { bottomMaximized: true, activeEditorKind: "log" },
  history: vi.fn(),
  repoAtRev: vi.fn(),
  diff: vi.fn(),
  confirm: vi.fn(),
  prompt: vi.fn(),
  open: vi.fn(),
  toast: vi.fn(),
  copy: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m.backend }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => ({ remotes: [] }) }));
vi.mock("@/stores/compareStore", () => ({ useCompareStore: () => m.compare }));
vi.mock("@/stores/historyStore", () => ({
  useHistoryStore: () => ({ openFileHistory: m.history }),
}));
vi.mock("@/stores/repoAtRevStore", () => ({ useRepoAtRevStore: () => ({ open: m.repoAtRev }) }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({ openRevDiff: m.diff }) }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => m.layout }));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => m.rewrite }));
vi.mock("@/composables/useConfirm", () => ({ confirmDialog: m.confirm, promptDialog: m.prompt }));
vi.mock("@/composables/useDialog", () => ({ openDialog: m.open }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (k: string) => k } } }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (k: string) => k, locale: ref("en") }) }));
vi.mock("@/composables/useToast", () => ({ toast: m.toast }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const commit = (sha: string, parents: string[] = []) => ({
  sha,
  shortSha: sha,
  parents,
  refs: sha === "a" ? ["HEAD -> main"] : [],
  subject: sha,
  author: "QA",
  authorEmail: "qa@example.invalid",
  authorTime: 1,
  graph: { lane: 0, color: 0, edges: [] },
});
let wrapper: ReturnType<typeof shallowMount>;
beforeEach(async () => {
  vi.resetAllMocks();
  setActivePinia(createPinia());
  m.ws = reactive({
    repoPath: "A",
    repoId: "A",
    isRepo: true,
    generation: 0,
    navigationToken() {
      return this.generation;
    },
  });
  m.rewrite.busy = false;
  m.layout.bottomMaximized = true;
  m.layout.activeEditorKind = "log";
  m.compare.tabs = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: m.copy },
  });
  const log = useLogStore();
  vi.spyOn(log, "load").mockResolvedValue();
  log.commits = [commit("a", ["b"]), commit("b", ["root"]), commit("root")];
  m.backend.logCommitDetails.mockImplementation(async ({ sha }) => ({ ...commit(sha), body: "" }));
  m.backend.logChangedFiles.mockImplementation(async () => [
    { path: "new.txt", origPath: "old.txt", status: "R" },
    { path: "z.txt", origPath: null, status: "M" },
  ]);
  await log.select("a");
  wrapper = shallowMount(LogView, {
    attachTo: document.body,
    global: {
      stubs: {
        PathTreeList: false,
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        VirtualList: {
          props: ["items"],
          methods: {
            isIndexInViewport: () => true,
            isIndexVisible: () => true,
            scrollToIndex: () => {},
          },
          template: '<div><slot v-for="(item,index) in items" :item="item" :index="index" /></div>',
        },
        ContextMenuSurface: {
          props: ["open"],
          template: '<div v-if="open" role="menu" @click.stop><slot /></div>',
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
  document.body.innerHTML = "";
});
const menu = (label: string) =>
  wrapper.findAll('[role="menuitem"]').find((b) => b.text() === label)!;
const tree = () => wrapper.getComponent({ name: "PathTreeList" });
const row = (path = "new.txt") => tree().get<HTMLElement>(`[data-path-tree-file="${path}"]`);
function listeners() {
  const props = tree().vm.$.vnode.props!;
  return { select: props.onSelect, open: props.onOpen, context: props.onContext };
}
function dispatch(file: HTMLElement, kind: "click" | " ") {
  if (kind === "click") file.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  else
    file.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
}

it.each(["click", " "] as const)(
  "keeps current rename selection on %s without opening a diff",
  async (kind) => {
    dispatch(row().element, kind);
    await nextTick();
    expect(tree().props("selectedPath")).toBe("new.txt");
    expect(row().attributes("aria-selected")).toBe("true");
    expect(m.diff).not.toHaveBeenCalled();
  },
);

it.each(["click", " "] as const)(
  "rejects a mounted old %s during commit selection",
  async (kind) => {
    const old = row().element;
    const pending = useLogStore().select("b");
    expect(old.isConnected).toBe(true);
    dispatch(old, kind);
    await pending;
    await flushPromises();
    expect(tree().props("selectedPath")).toBeNull();
    expect(m.diff).not.toHaveBeenCalled();
  },
);

it.each(["select", "open", "context"] as const)(
  "keeps the new file menu and selection after a captured old %s",
  async (action) => {
    const old = listeners();
    const file = { ...useLogStore().changedFiles[0]! };
    await useLogStore().select("b");
    await flushPromises();
    await row("z.txt").trigger("contextmenu", { clientX: 10, clientY: 10 });
    expect(wrapper.find('[role="menu"]').exists()).toBe(true);
    await old[action](action === "context" ? { file, x: 20, y: 20 } : file);
    await flushPromises();
    expect(tree().props("selectedPath")).toBe("z.txt");
    expect(wrapper.find('[role="menu"]').exists()).toBe(true);
    expect(m.diff).not.toHaveBeenCalled();
    await menu("actions.showDiff").trigger("click");
    expect(m.diff).toHaveBeenCalledExactlyOnceWith("z.txt", "root", "b", undefined);
  },
);

it.each(
  ["path", "rename", "status"].flatMap((change) =>
    (["select", "open", "context"] as const).map((action) => ({ change, action })),
  ),
)(
  "rejects obsolete $change metadata for $action without closing the current menu",
  async ({ change, action }) => {
    const file = { ...useLogStore().changedFiles[0]! };
    if (change === "path") file.path = "missing.txt";
    else if (change === "rename") file.origPath = "another.txt";
    else file.status = "D";
    await row("z.txt").trigger("contextmenu", { clientX: 10, clientY: 10 });
    await listeners()[action](action === "context" ? { file, x: 20, y: 20 } : file);
    await flushPromises();
    expect(tree().props("selectedPath")).toBe("z.txt");
    expect(wrapper.find('[role="menu"]').exists()).toBe(true);
    expect(m.diff).not.toHaveBeenCalled();
  },
);

it.each(["select", "open", "context"] as const)(
  "rejects captured %s through a same-commit refresh",
  async (action) => {
    const old = listeners(),
      log = useLogStore(),
      file = { ...log.changedFiles[0]! };
    await log.retryDetails();
    await flushPromises();
    await row("z.txt").trigger("contextmenu", { clientX: 10, clientY: 10 });
    await old[action](action === "context" ? { file, x: 20, y: 20 } : file);
    await flushPromises();
    expect(tree().props("selectedPath")).toBe("z.txt");
    expect(wrapper.find('[role="menu"]').exists()).toBe(true);
    expect(m.diff).not.toHaveBeenCalled();
  },
);

it.each(["files", "details"])(
  "does not revive old selection after replacing only %s",
  async (source) => {
    const old = listeners(),
      log = useLogStore(),
      file = { ...log.changedFiles[0]! };
    if (source === "files") log.changedFiles = log.changedFiles.map((f) => ({ ...f }));
    else log.details = { ...log.details! };
    await flushPromises();
    await row("z.txt").trigger("click");
    old.select(file);
    await nextTick();
    expect(tree().props("selectedPath")).toBe("z.txt");
  },
);

it.each(["click", " "] as const)(
  "rejects a mounted old %s during failed refresh and allows retry",
  async (kind) => {
    const old = row().element,
      log = useLogStore(),
      response = deferred<any[]>();
    m.backend.logChangedFiles.mockReturnValueOnce(response.promise);
    const pending = log.retryDetails();
    dispatch(old, kind);
    response.reject(new Error("controlled file read failure"));
    await expect(pending).rejects.toThrow("controlled file read failure");
    await flushPromises();
    expect(wrapper.findComponent(PathTreeList).exists()).toBe(false);
    await log.retryDetails();
    await flushPromises();
    expect(tree().props("selectedPath")).toBeNull();
    dispatch(row().element, kind);
    await nextTick();
    expect(tree().props("selectedPath")).toBe("new.txt");
  },
);

it.each(["repository", "same-path", "identity"])(
  "rejects captured selection after %s navigation",
  async (kind) => {
    const old = listeners(),
      file = { ...useLogStore().changedFiles[0]! };
    if (kind === "repository") m.ws.repoPath = "B";
    else if (kind === "same-path") m.ws.generation++;
    else m.ws.repoId = "B";
    old.select(file);
    await flushPromises();
    // A path change clears Log; identity changes can retain its visible data.
    if (wrapper.findComponent(PathTreeList).exists())
      expect(tree().props("selectedPath")).toBeNull();
    const log = useLogStore();
    log.commits = [commit("a", ["b"]), commit("b", ["root"])];
    await log.select("b");
    await flushPromises();
    expect(tree().props("selectedPath")).toBeNull();
  },
);

it("preserves current copied metadata selection and valid double-click/keyboard opening", async () => {
  listeners().select({ ...useLogStore().changedFiles[0]!, directoryLeaf: false });
  await nextTick();
  expect(tree().props("selectedPath")).toBe("new.txt");
  await row().trigger("dblclick");
  expect(m.diff).toHaveBeenCalledExactlyOnceWith("new.txt", "b", "a", "old.txt");
  m.diff.mockClear();
  await tree().get('[role="tree"]').trigger("keydown", { key: "Enter" });
  expect(m.diff).toHaveBeenCalledExactlyOnceWith("new.txt", "b", "a", "old.txt");
});
