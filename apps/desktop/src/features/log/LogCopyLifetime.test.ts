import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { reactive, ref } from "vue";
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
  m.copy.mockResolvedValue(undefined);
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
  m.backend.logChangedFiles.mockResolvedValue([
    { path: "new.txt", origPath: "old.txt", status: "R" },
  ]);
  await log.select("a");
  wrapper = shallowMount(LogView, {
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
afterEach(() => wrapper.unmount());
const menu = (label: string) =>
  wrapper.findAll('[role="menuitem"]').find((b) => b.text() === label)!;
const context = async (index = 0) =>
  wrapper.findAll('[role="option"]')[index]!.trigger("contextmenu", { clientX: 100, clientY: 100 });

// Observe the real menu handler, rather than trigger()'s Vue render tick.
const invokeCopy = (): Promise<void> =>
  (menu("log.copyRevision").element as any).__vnode.props.onClick();

it.each(["repository", "same-path", "identity", "unmount", "new-copy"])(
  "releases the pending copy handler after %s",
  async (change) => {
    const response = deferred<void>();
    m.copy.mockReturnValueOnce(response.promise);
    await context();
    const pending = invokeCopy();
    let done = false;
    void pending.then(() => {
      done = true;
    });
    await flushPromises();
    expect(done).toBe(false);
    expect(m.copy).toHaveBeenCalledExactlyOnceWith("a");
    if (change === "repository") m.ws.repoPath = "B";
    if (change === "same-path") ++m.ws.generation;
    if (change === "identity") m.ws.repoId = "B";
    if (change === "unmount") wrapper.unmount();
    if (change === "new-copy") {
      await context(1);
      await invokeCopy();
    }
    await flushPromises();
    expect(done).toBe(true);
    expect(m.toast).toHaveBeenCalledTimes(change === "new-copy" ? 1 : 0);
    response.reject(new Error("late external failure"));
    await flushPromises();
    expect(m.toast).toHaveBeenCalledTimes(change === "new-copy" ? 1 : 0);
  },
);

it.each(["success", "failure"])(
  "suppresses an older copy's late %s after a newer copy completes",
  async (outcome) => {
    const response = deferred<void>();
    m.copy.mockReturnValueOnce(response.promise);
    await context();
    const old = invokeCopy();
    await context(1);
    await invokeCopy();
    expect(m.copy.mock.calls).toEqual([["a"], ["b"]]);
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: "log.copiedRevision" });
    if (outcome === "success") response.resolve();
    else response.reject(new Error("obsolete failure"));
    await old;
    await flushPromises();
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: "log.copiedRevision" });
  },
);

it.each(["success", "failure"])(
  "retains current copy %s feedback after commit selection",
  async (outcome) => {
    const response = deferred<void>();
    m.copy.mockReturnValueOnce(response.promise);
    await context();
    const pending = invokeCopy();
    await useLogStore().select("b");
    expect(m.copy).toHaveBeenCalledExactlyOnceWith("a");
    expect(m.toast).not.toHaveBeenCalled();
    if (outcome === "success") response.resolve();
    else response.reject(new Error("clipboard denied"));
    await pending;
    expect(m.toast).toHaveBeenCalledExactlyOnceWith(
      outcome === "success"
        ? { title: "log.copiedRevision" }
        : { title: "log.failed", description: "clipboard denied" },
    );
  },
);

it("keeps an accepted copy alive when another menu is merely opened", async () => {
  const response = deferred<void>();
  m.copy.mockReturnValueOnce(response.promise);
  await context();
  const pending = invokeCopy();
  await context(1);
  response.resolve();
  await pending;
  expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: "log.copiedRevision" });
  expect(wrapper.find('[role="menu"]').exists()).toBe(true);
  expect(m.copy).toHaveBeenCalledExactlyOnceWith("a");
});

it("does not let an old finalizer release the newer copy's cancellation", async () => {
  const first = deferred<void>(),
    second = deferred<void>();
  m.copy.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  await context();
  const a = invokeCopy();
  await context(1);
  const b = invokeCopy();
  await a;
  let done = false;
  void b.then(() => {
    done = true;
  });
  await flushPromises();
  expect(done).toBe(false);
  ++m.ws.generation;
  await flushPromises();
  expect(done).toBe(true);
  first.reject(new Error("first"));
  second.reject(new Error("second"));
  await flushPromises();
  expect(m.toast).not.toHaveBeenCalled();
});

it.each(["success", "failure"])(
  "keeps only the third of three copies when older requests %s",
  async (outcome) => {
    const first = deferred<void>(),
      second = deferred<void>();
    m.copy.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await context();
    const a = invokeCopy();
    await context(1);
    const b = invokeCopy();
    await context(2);
    await invokeCopy();
    if (outcome === "success") {
      first.resolve();
      second.resolve();
    } else {
      first.reject(new Error("first"));
      second.reject(new Error("second"));
    }
    await Promise.all([a, b]);
    expect(m.copy.mock.calls).toEqual([["a"], ["b"], ["root"]]);
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: "log.copiedRevision" });
  },
);

it.each(["success", "failure"])(
  "suppresses feedback when navigation coincides with clipboard %s",
  async (outcome) => {
    const response = deferred<void>();
    m.copy.mockReturnValueOnce(response.promise);
    await context();
    const pending = invokeCopy();
    if (outcome === "success") response.resolve();
    else response.reject(new Error("navigation race"));
    ++m.ws.generation;
    await pending;
    expect(m.toast).not.toHaveBeenCalled();
  },
);

it("can copy again after a current failure without retaining the error", async () => {
  m.copy.mockRejectedValueOnce(new Error("denied"));
  await context();
  await invokeCopy();
  expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: "log.failed", description: "denied" });
  await context(1);
  await invokeCopy();
  expect(m.copy.mock.calls).toEqual([["a"], ["b"]]);
  expect(m.toast.mock.calls).toEqual([
    [{ title: "log.failed", description: "denied" }],
    [{ title: "log.copiedRevision" }],
  ]);
});
