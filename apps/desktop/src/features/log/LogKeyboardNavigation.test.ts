import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, shallowMount, type VueWrapper } from "@vue/test-utils";
import { createPinia, disposePinia, setActivePinia, type Pinia } from "pinia";
import { nextTick, reactive, ref } from "vue";
import { useLogStore } from "@/stores/logStore";
import VirtualList from "@/components/common/VirtualList.vue";
import LogView from "./LogView.vue";

const m = vi.hoisted(() => ({
  workspace: {} as any,
  settings: {} as any,
  backend: { logCommitDetails: vi.fn(), logChangedFiles: vi.fn(), logLocate: vi.fn(), logQuery: vi.fn() },
  copy: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => m.backend }));
vi.mock("@/lib/clipboard", () => ({ writeClipboardText: m.copy }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => m.workspace }));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => m.settings }));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => ({ remotes: [] }) }));
vi.mock("@/stores/compareStore", () => ({ useCompareStore: () => ({ tabs: [] }) }));
vi.mock("@/stores/historyStore", () => ({ useHistoryStore: () => ({}) }));
vi.mock("@/stores/repoAtRevStore", () => ({ useRepoAtRevStore: () => ({}) }));
vi.mock("@/stores/diffStore", () => ({ useDiffStore: () => ({}) }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => ({}) }));
vi.mock("@/stores/rewriteStore", () => ({
  useRewriteStore: () => ({ busy: false, repositoryToken: () => 1 }),
}));
vi.mock("@/composables/useConfirm", () => ({ confirmDialog: vi.fn(), promptDialog: vi.fn() }));
vi.mock("@/composables/useDialog", () => ({ openDialog: vi.fn() }));
vi.mock("@/composables/useToast", () => ({ toast: m.toast }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key, locale: ref("en") }) }));

const commit = (index: number, grouped = false) => ({
  sha: `c${index}`,
  shortSha: `c${index}`,
  subject: `Commit ${index}`,
  parents: grouped || index === 1999 ? [] : [`c${index + 1}`],
  refs: grouped ? [`branch-${index}`] : [],
  author: "QA",
  authorEmail: "qa@example.invalid",
  authorTime: 1,
  graph: { lane: 0, color: 0, edges: [] },
});
let pinia: Pinia;
let wrapper: VueWrapper;
let port: HTMLElement;
let frames: Map<number, FrameRequestCallback>;
let frameId = 0;
const log = () => useLogStore(pinia);
const row = (index: number) =>
  wrapper.get<HTMLElement>(`[role="option"][aria-label="Commit ${index} (c${index})"]`).element;
function key(target: Element, name: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
    ...options,
  });
  target.dispatchEvent(event);
  return event;
}
async function render() {
  await nextTick();
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach((callback) => callback(0));
  await flushPromises();
}
async function create(mode: "flat" | "tree", grouped = false) {
  m.settings.settings.git.logListMode = mode;
  log().commits = Array.from({ length: 2000 }, (_, index) => commit(index, grouped));
  await log().select("c0");
  wrapper = shallowMount(LogView, {
    attachTo: document.body,
    global: {
      stubs: {
        Splitpanes: { template: "<div><slot /></div>" },
        Pane: { template: "<div><slot /></div>" },
        Tip: { template: "<span><slot /></span>" },
        Button: { template: "<button><slot /></button>" },
        VirtualList: false,
        LogLoadMore: false,
        ContextMenuSurface: false,
        Teleport: false,
      },
    },
  });
  await render();
  port = (wrapper.findComponent(VirtualList).vm as unknown as { el: HTMLElement }).el;
  Object.defineProperty(port, "clientHeight", { configurable: true, value: 220 });
  row(0).focus();
}
beforeEach(() => {
  vi.clearAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
  frames = new Map();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  m.workspace = reactive({
    repoPath: "A",
    repoId: "A",
    isRepo: true,
    generation: 0,
    navigationToken() {
      return this.generation;
    },
  });
  m.settings = reactive({ settings: { git: { logListMode: "flat" } } });
  m.backend.logCommitDetails.mockImplementation(async ({ sha }) => ({
    ...commit(Number(sha.slice(1))),
    body: "",
  }));
  m.backend.logChangedFiles.mockResolvedValue([]);
  m.backend.logLocate.mockReset();
  m.backend.logQuery.mockReset();
  vi.spyOn(log(), "load").mockResolvedValue();
});
afterEach(() => {
  wrapper?.unmount();
  disposePinia(pinia);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe.each(["flat", "tree"] as const)("%s Log keyboard", (mode) => {
  it("keeps newer paging focus and guards repeated requests while history is busy", async () => {
    await create(mode);
    log().startOffset = 200;
    await render();
    const previous = vi.spyOn(log(), "loadPrevious").mockImplementation(async () => {
      log().loadingPrevious = true;
    });
    const button = wrapper.findAll("button").find((b) => b.text() === "log.loadNewer")!;
    button.element.focus();
    log().locating = true;
    await render();
    await button.trigger("click");
    expect(previous).not.toHaveBeenCalled();
    log().locating = false;
    await render();
    await button.trigger("click");
    expect(button.element.disabled).toBe(false);
    expect(button.attributes("aria-busy")).toBe("true");
    expect(button.attributes("aria-disabled")).toBe("true");
    expect(button.text()).toContain("log.loadingMore");
    await button.trigger("click");
    expect(previous).toHaveBeenCalledOnce();
    log().loadingPrevious = false;
    await render();
    expect(document.activeElement === button.element).toBe(true);
    expect(button.attributes("aria-disabled")).toBe("false");
    await button.trigger("click");
    expect(previous).toHaveBeenCalledTimes(2);
    log().loadingPrevious = false;
    log().startOffset = 0;
    await render();
    expect(button.element.isConnected).toBe(false);
    expect(document.activeElement === port).toBe(true);
  });

  it.each(["log.backToLatest", "input"])(
    "only moves focus inside the disappearing newer controls: %s",
    async (target) => {
      await create(mode);
      log().startOffset = 50;
      await render();
      const input = wrapper.get<HTMLInputElement>("input").element;
      const latest = wrapper.findAll("button").find((b) => b.text() === "log.backToLatest")!;
      (target === "input" ? input : latest.element).focus();
      log().startOffset = 0;
      await render();
      expect(document.activeElement === (target === "input" ? input : port)).toBe(true);
    },
  );

  it("keeps the paging control focused while busy and returns focus at the last page", async () => {
    await create(mode);
    log().truncated = true;
    await render();
    const more = vi.spyOn(log(), "loadMore").mockImplementation(async () => {
      log().loadingMore = true;
    });
    const button = wrapper.findAll("button").find((b) => b.text() === "log.loadMore")!;
    button.element.focus();
    await button.trigger("click");
    await render();
    expect(document.activeElement === button.element).toBe(true);
    expect(button.attributes("aria-busy")).toBe("true");
    expect(button.attributes("aria-disabled")).toBe("true");
    expect(button.text()).toBe("log.loadingMore");
    await button.trigger("click");
    expect(more).toHaveBeenCalledOnce();
    log().loadingMore = false;
    await render();
    expect(document.activeElement === button.element).toBe(true);
    await button.trigger("click");
    expect(more).toHaveBeenCalledTimes(2);
    log().truncated = false;
    log().loadingMore = false;
    await render();
    expect(button.element.isConnected).toBe(false);
    expect(document.activeElement === port).toBe(true);
    expect(port.getAttribute("role")).toBe("listbox");
    expect(port.getAttribute("aria-label")).toBe("toolWindows.log");
    expect(port.getAttribute("aria-multiselectable")).toBe("true");
  });

  it("returns focus to the list when an appended page moves the footer away", async () => {
    await create(mode);
    log().truncated = true;
    await render();
    const button = wrapper.get<HTMLButtonElement>("[data-log-load-more]").element;
    button.focus();
    log().commits = [...log().commits, commit(2000)];
    await render();
    expect(button.isConnected).toBe(true);
    expect(document.activeElement).toBe(port);
  });

  it("does not steal another control's focus when pagination ends", async () => {
    await create(mode);
    log().loadingMore = true;
    await render();
    const input = wrapper.get<HTMLInputElement>("input").element;
    input.focus();
    log().loadingMore = false;
    await render();
    expect(document.activeElement === input).toBe(true);
  });

  it("opens the last selected commit menu without revisiting unrelated commits", async () => {
    await create(mode);
    key(row(0), "End");
    await render();
    key(row(1999), "a", { ctrlKey: true });
    await render();
    const first = log().commits[0]!;
    const sha = first.sha;
    const read = vi.fn(() => sha);
    Object.defineProperty(first, "sha", { configurable: true, get: read });
    row(1999).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await render();
    expect(read).not.toHaveBeenCalled();
    expect(log().selectedShas).toHaveLength(2000);
    const copy = document.querySelector<HTMLElement>('[role="menuitem"]')!;
    expect(copy.textContent).toContain("log.copyRevision");
    copy.click();
    await render();
    expect(m.copy).toHaveBeenCalledExactlyOnceWith("c1999");
  });

  it("reuses child relationships when walking back from the last commit", async () => {
    await create(mode);
    const last = log().commits.at(-1)!;
    const lastParents = last.parents;
    const readLast = vi.fn(() => lastParents);
    Object.defineProperty(last, "parents", { get: readLast, configurable: true });
    key(row(1), "ArrowRight");
    await render();
    expect(log().selectedSha).toBe("c0");
    expect(readLast).not.toHaveBeenCalled();
    key(row(0), "End");
    await render();
    const first = log().commits[0]!;
    const parents = first.parents;
    const read = vi.fn(() => parents);
    Object.defineProperty(first, "parents", { get: read, configurable: true });
    key(row(1999), "ArrowRight");
    await render();
    read.mockClear();
    for (const index of [1998, 1997, 1996]) {
      key(row(index), "ArrowRight", { repeat: true });
      await render();
      expect(log().selectedSha).toBe(`c${index - 1}`);
    }
    expect(read).not.toHaveBeenCalled();
  });

  it("follows the first listed child including merge edges after history replacement", async () => {
    await create(mode);
    const merge = { ...commit(0), parents: ["c1", "c3"] };
    const other = { ...commit(2), parents: ["c3"] };
    const base = commit(3);
    log().commits = [merge, other, base];
    await render();
    key(row(3), "ArrowRight");
    await render();
    expect(log().selectedSha).toBe("c0");
    log().commits = [other, merge, base];
    await render();
    key(row(3), "ArrowRight");
    await render();
    expect(log().selectedSha).toBe("c2");
    key(row(2), "ArrowLeft", { shiftKey: true });
    await render();
    expect(log().selectedSha).toBe("c3");
    expect(log().selectedShas).toContain("c2");
  });

  it.each(["parent", "go-to"])("releases the %s view handler on unmount before the store read settles", async (kind) => {
    await create(mode);
    log().commits = [{ ...commit(0), parents: ["c2000"] }, ...log().commits.slice(1)];
    await render();
    let release!: (value: any) => void;
    m.backend.logLocate.mockReturnValue(new Promise(resolve => { release = resolve; }));
    m.backend.logQuery.mockResolvedValue({ commits: [commit(2000)], nextOffset: 2001, truncated: false });
    let finished = false;
    let pending: Promise<void>;
    if(kind === "parent") {
      pending = (row(0) as any).__vnode.props.onKeydown(new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true }));
    } else {
      log().goToInput = "c2000";
      pending = (wrapper.vm.$ as unknown as { setupState: { goToCommit: () => Promise<void> } }).setupState.goToCommit();
    }
    const observed = pending.then(() => { finished = true; });
    wrapper.unmount();
    await flushPromises();
    const released = finished;
    release({ sha: "c2000", offset: 2000 });
    await observed;
    await render();
    expect(released).toBe(true);
    expect(m.toast).not.toHaveBeenCalled();
  });

  it("preserves the Go to draft while navigating an unloaded parent", async () => {
    await create(mode);
    log().commits = [{ ...commit(0), parents: ["c2000"] }, ...log().commits.slice(1)];
    log().goToInput = "unfinished branch draft";
    await render();
    m.backend.logLocate.mockResolvedValue({ sha: "c2000", offset: 2000 });
    m.backend.logQuery.mockResolvedValue({ commits: [commit(2000)], nextOffset: 2001, truncated: false });
    key(row(0), "ArrowLeft");
    await render();
    await render();
    expect(log().selectedSha).toBe("c2000");
    expect(log().goToInput).toBe("unfinished branch draft");
    expect(document.activeElement).toBe(row(2000));
  });

  it.each(["success", "error", "move focus"])(
    "keeps Go to focus and guards repeat lookups during a slow %s",
    async (outcome) => {
      await create(mode);
      await wrapper.get("[data-log-locate]").trigger("click");
      const input = wrapper.get<HTMLInputElement>('input[placeholder="log.goToPlaceholder"]');
      const request = vi.spyOn(log(), "goToHashOrRef");
      let finish!: () => void;
      m.backend.logLocate.mockImplementation(
        () =>
          new Promise((resolve, reject) => {
            finish = () =>
              outcome === "error" ? reject(new Error("unknown")) : resolve({ sha: "c2", offset: 2 });
          }),
      );
      input.element.focus();
      await input.setValue("main");
      key(input.element, "Enter");
      await render();
      expect(input.element.disabled).toBe(false);
      expect(input.element.readOnly).toBe(true);
      expect(input.attributes("aria-busy")).toBe("true");
      expect(document.activeElement === input.element).toBe(true);
      expect(wrapper.text()).toContain("log.locating");
      expect(key(input.element, "Enter").defaultPrevented).toBe(true);
      expect(request).toHaveBeenCalledOnce();
      if (outcome === "move focus") row(0).focus();
      finish();
      await render();
      expect(input.element.readOnly).toBe(false);
      expect(input.attributes("aria-busy")).toBe("false");
      expect(input.element.value).toBe("main");
      expect(document.activeElement === (outcome === "move focus" ? row(0) : input.element)).toBe(true);
      expect(log().selectedSha).toBe(outcome === "error" ? "c0" : "c2");
      expect(m.toast).toHaveBeenCalledTimes(outcome === "error" ? 1 : 0);
    },
  );

  it("unlocks Go to after selecting a row while parent lookup is unresolved", async () => {
    await create(mode);
    log().commits = [{ ...commit(0), parents: ["c2000"] }, ...log().commits.slice(1)];
    await render();
    m.backend.logLocate.mockReturnValue(new Promise(() => {}));
    key(row(0), "ArrowLeft");
    await render();
    const input = wrapper.get<HTMLInputElement>('input[placeholder="log.goToPlaceholder"]');
    expect(input.element.readOnly).toBe(true);
    row(1).click();
    await render();
    expect(log().selectedSha).toBe("c1");
    expect(input.element.readOnly).toBe(false);
  });

  it.each(["click", "ctrl", "shift", "context", "keyboard", "keyboard-menu"])(
    "ignores a removed displayed row during deferred layout: %s",
    async (gesture) => {
      await create(mode);
      const stale = row(1);
      log().commits = [commit(0), commit(2), commit(3)];
      await nextTick();
      const details = log().details;
      m.backend.logCommitDetails.mockClear();
      m.backend.logChangedFiles.mockClear();
      if (gesture === "keyboard") key(row(0), "ArrowDown");
      else if (gesture === "keyboard-menu") key(stale, "F10", { shiftKey: true });
      else stale.dispatchEvent(new MouseEvent(gesture === "context" ? "contextmenu" : "click", {
        bubbles: true, cancelable: true, ctrlKey: gesture === "ctrl", shiftKey: gesture === "shift",
      }));
      await render();
      expect(log().selectedSha).toBe("c0");
      expect(log().selectedShas).toEqual(["c0"]);
      expect(log().details).toBe(details);
      expect(m.backend.logCommitDetails).not.toHaveBeenCalled();
      expect(m.backend.logChangedFiles).not.toHaveBeenCalled();
      expect(document.querySelector('[role="menu"]')).toBeNull();
    },
  );

  it("reads only the displayed interval for a short Shift selection", async () => {
    await create(mode);
    const { commitNavigation } = (wrapper.vm.$ as unknown as {
      setupState: { commitNavigation: { shas: string[] } };
    }).setupState;
    const readOutside = vi.fn(() => "c1000");
    Object.defineProperty(commitNavigation.shas, 1000, { get: readOutside, configurable: true });
    key(row(0), "ArrowDown", { shiftKey: true });
    await render();
    row(3).dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    await render();
    expect(log().selectedShas).toEqual(["c0", "c1", "c2", "c3"]);
    expect(readOutside).not.toHaveBeenCalled();
  });

  it("selects only the clicked commit when the displayed anchor was removed", async () => {
    await create(mode);
    log().commits = [commit(1), commit(2), commit(3)];
    await nextTick();
    row(3).dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    await render();
    expect(log().selectedShas).toEqual(["c3"]);
  });

  it("keeps a displayed range in display order while omitting removed commits", async () => {
    await create(mode);
    log().commits = [commit(2), commit(0), commit(3)];
    await nextTick();
    row(3).dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    await render();
    expect(log().selectedSha).toBe("c3");
    expect(log().selectedShas).toEqual(["c0", "c2", "c3"]);
    expect(log().details?.sha).toBe("c3");
  });

  it("ignores navigation from a removed focused row without invalidating current details", async () => {
    await create(mode);
    const stale = row(1);
    let release!: (value: any) => void;
    m.backend.logCommitDetails.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    const reading = log().select("c2");
    await flushPromises();
    log().commits = [commit(0), commit(2), commit(3)];
    await nextTick();
    m.backend.logCommitDetails.mockClear();
    m.backend.logChangedFiles.mockClear();
    for (const name of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageDown", "Enter"])
      key(stale, name);
    release({ ...commit(2), body: "current details" });
    await reading;
    await render();
    expect(log().selectedSha).toBe("c2");
    expect(log().details?.body).toBe("current details");
    expect(m.backend.logCommitDetails).not.toHaveBeenCalled();
    expect(m.backend.logChangedFiles).not.toHaveBeenCalled();
    expect(m.backend.logLocate).not.toHaveBeenCalled();
  });

  it("allows a surviving displayed row during deferred layout and resumes navigation", async () => {
    await create(mode);
    log().commits = [commit(0), commit(2), commit(3)];
    await nextTick();
    row(2).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await render();
    expect(log().selectedSha).toBe("c2");
    row(2).focus();
    key(row(2), "ArrowDown");
    await render();
    expect(log().selectedSha).toBe("c3");
    expect(document.activeElement).toBe(row(3));
  });

  it("allows visible selection while a replacement query has not returned", async () => {
    await create(mode);
    log().loading = true;
    row(1).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await render();
    expect(log().selectedSha).toBe("c1");
    expect(log().details?.sha).toBe("c1");
  });

  it.each(["ctrlKey", "metaKey"] as const)("selects all loaded commits with %s+A while keeping focus and details", async (modifier) => {
    await create(mode);
    await log().select("c4");
    await render();
    row(4).focus();
    const details = log().details;
    m.backend.logCommitDetails.mockClear();
    const event = key(row(4), "a", { [modifier]: true });
    await render();
    expect(event.defaultPrevented).toBe(true);
    expect(log().selectedShas).toEqual(log().commits.map((commit) => commit.sha));
    expect(log().selectedSha).toBe("c4");
    expect(document.activeElement).toBe(row(4));
    expect(log().details).toBe(details);
    expect(m.backend.logCommitDetails).not.toHaveBeenCalled();
    key(row(4), "ArrowDown", { shiftKey: true });
    await render();
    expect(log().selectedShas).toEqual(["c4", "c5"]);
  });

  it("selects displayed commit order without adding group headings", async () => {
    await create(mode);
    log().commits = [
      { ...commit(0), parents: ["c2"], refs: ["main"] },
      { ...commit(1), parents: ["c3"], refs: ["topic"] },
      { ...commit(2), parents: ["c3"] },
      { ...commit(3), parents: [] },
    ];
    await render();
    key(row(0), "a", { ctrlKey: true });
    await render();
    expect(log().selectedShas).toEqual(mode === "tree" ? ["c0", "c2", "c3", "c1"] : ["c0", "c1", "c2", "c3"]);
    key(row(0), "F10", { shiftKey: true });
    await render();
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    key(document.activeElement!, "Escape");
    await render();
    expect(document.activeElement).toBe(row(0));
    expect(log().selectedShas).toHaveLength(4);
  });

  it("selects all from the virtual scrollport without moving the viewport or loading pages", async () => {
    await create(mode);
    port.scrollTop = 10000;
    port.dispatchEvent(new Event("scroll"));
    await render();
    port.focus();
    const more = vi.spyOn(log(), "loadMore");
    key(port, "a", { ctrlKey: true });
    await render();
    expect(log().selectedShas).toHaveLength(2000);
    expect(log().selectedSha).toBe("c0");
    expect(document.activeElement).toBe(port);
    expect(port.scrollTop).toBe(10000);
    expect(more).not.toHaveBeenCalled();
  });

  it("starts all-selection from an empty selection without taking scrollport focus", async () => {
    await create(mode);
    await log().select("c0", true);
    await render();
    port.focus();
    key(port, "a", { ctrlKey: true });
    await render();
    expect(log().selectedShas).toHaveLength(2000);
    expect(log().selectedSha).toBe("c0");
    expect(log().details?.sha).toBe("c0");
    expect(document.activeElement).toBe(port);
  });

  it.each(["ctrlKey", "metaKey"])("moves focus off a row toggled out by %s", async (modifier) => {
    await create(mode);
    await log().select("c1", true);
    await render();
    row(1).focus();
    row(1).dispatchEvent(new MouseEvent("click", { bubbles: true, [modifier]: true }));
    await render();
    expect(log().selectedShas).toEqual(["c0"]);
    expect(document.activeElement === row(0)).toBe(true);
    key(document.activeElement!, "F10", { shiftKey: true });
    await render();
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    expect(log().selectedShas).toEqual(["c0"]);
  });

  it("keeps keyboard focus on the list after toggling off the last selection", async () => {
    await create(mode);
    row(0).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    await render();
    expect(log().selectedShas).toEqual([]);
    expect(document.activeElement === port).toBe(true);
    key(document.activeElement!, "F10", { shiftKey: true });
    await render();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(log().selectedShas).toEqual([]);
  });

  it("does not scroll back to a distant selection when toggling off a row", async () => {
    await create(mode);
    port.scrollTop = 22000;
    port.dispatchEvent(new Event("scroll"));
    await render();
    await log().select("c1002", true);
    await render();
    row(1002).focus();
    row(1002).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    await render();
    expect(log().selectedSha).toBe("c0");
    expect(port.scrollTop).toBe(22000);
    expect(document.activeElement === port).toBe(true);
  });

  it("corrects the second press of a Ctrl double-click without stealing external focus", async () => {
    await create(mode);
    await log().select("c1", true);
    await render();
    for (const detail of [1, 2]) {
      row(1).focus();
      row(1).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true, detail }));
      await render();
      expect(log().selectedShas).toEqual(["c0"]);
      expect(document.activeElement === row(0)).toBe(true);
    }
    const input = wrapper.get("input").element;
    input.focus();
    row(0).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    await render();
    expect(document.activeElement === input).toBe(true);
  });

  it("keeps the focused row when it was previously deselected", async () => {
    await create(mode);
    await log().select("c1", true);
    await log().select("c1", true);
    await render();
    row(1).focus();
    key(row(1), "a", { ctrlKey: true });
    await render();
    expect(log().selectedShas).toHaveLength(2000);
    expect(log().selectedSha).toBe("c1");
    expect(document.activeElement).toBe(row(1));
    expect(log().details?.sha).toBe("c1");
  });

  it("does not handle select-all in filter inputs or with unrelated modifiers", async () => {
    await create(mode);
    const input = wrapper.get('input').element;
    input.focus();
    expect(key(input, "a", { ctrlKey: true }).defaultPrevented).toBe(false);
    for (const options of [{}, { ctrlKey: true, shiftKey: true }, { ctrlKey: true, altKey: true }, { ctrlKey: true, isComposing: true }, { ctrlKey: true, keyCode: 229 }]) {
      row(0).focus();
      expect(key(row(0), "a", options).defaultPrevented).toBe(false);
    }
    await render();
    expect(log().selectedShas).toEqual(["c0"]);
  });

  it("consumes held select-all keys without repeating work and leaves menus independent", async () => {
    await create(mode);
    const all = vi.spyOn(log(), "selectAll");
    expect(key(row(0), "ф", { code: "KeyA", ctrlKey: true }).defaultPrevented).toBe(true);
    await render();
    expect(key(row(0), "a", { ctrlKey: true, repeat: true }).defaultPrevented).toBe(true);
    expect(all).toHaveBeenCalledOnce();
    key(row(0), "F10", { shiftKey: true });
    await render();
    const menu = document.querySelector('[role="menu"]')!;
    expect(menu).not.toBeNull();
    key(document.activeElement!, "a", { ctrlKey: true });
    await render();
    expect(all).toHaveBeenCalledOnce();
    expect(log().selectedShas).toHaveLength(2000);
  });

  it("keeps shared-reference history compact and preserves range/menu navigation", async () => {
    await create(mode);
    log().commits = [
      { ...commit(0), parents: ["c1"], refs: ["main", ...Array.from({ length: 6000 }, (_, i) => `alias-${i}`)] },
      { ...commit(1), parents: [], refs: ["base"] },
      { ...commit(2), parents: [], refs: ["topic"] },
    ];
    await render();
    const items = (wrapper.findComponent(VirtualList).props() as { items: unknown[] }).items;
    expect(items).toHaveLength(mode === "tree" ? 5 : 3);
    expect(log().commits[0]!.refs).toHaveLength(6001);
    row(0).focus();
    key(row(0), "PageDown", { shiftKey: true });
    await render();
    expect(log().selectedShas).toEqual(["c0", "c1", "c2"]);
    expect(document.activeElement).toBe(row(2));
    key(row(2), "F10", { shiftKey: true });
    await render();
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    key(document.activeElement!, "Escape");
    await render();
    expect(document.activeElement).toBe(row(2));
    expect(log().selectedShas).toEqual(["c0", "c1", "c2"]);
  });

  it.each(["locate", "window"])("keeps repeated parent navigation on one %s read", async (stage) => {
    await create(mode);
    log().commits = [{ ...commit(0), parents: ["c2000"] }, ...log().commits.slice(1)];
    await render();
    let release!: (value: any) => void;
    const pending = new Promise((resolve) => { release = resolve; });
    m.backend.logLocate.mockResolvedValue({ sha: "c2000", offset: 2000 });
    m.backend.logQuery.mockResolvedValue({ commits: [commit(2000)], nextOffset: 2001, truncated: false });
    if (stage === "locate") m.backend.logLocate.mockReturnValue(pending);
    else m.backend.logQuery.mockReturnValue(pending);
    const scroll = vi.spyOn(wrapper.findComponent(VirtualList).vm.$.exposed!, "scrollToIndex");
    key(row(0), "ArrowLeft");
    await render();
    for (let i = 0; i < 3; i++) key(row(0), "ArrowLeft", { repeat: i < 2 });
    const reads = m.backend.logLocate.mock.calls.length;
    release(stage === "locate" ? { sha: "c2000", offset: 2000 } : { commits: [commit(2000)], nextOffset: 2001, truncated: false });
    await render();
    await render();
    expect(reads).toBe(1);
    expect(m.backend.logQuery).toHaveBeenCalledOnce();
    expect(log().selectedSha).toBe("c2000");
    expect(document.activeElement).toBe(row(2000));
    expect(scroll).toHaveBeenCalledOnce();
    expect(log().locating).toBe(false);
  });
  it("shows one parent navigation error and can retry after repeated arrows", async () => {
    await create(mode);
    log().commits = [{ ...commit(0), parents: ["c2000"] }, ...log().commits.slice(1)];
    await render();
    let reject!: (error: Error) => void;
    m.backend.logLocate.mockReturnValue(new Promise((_, no) => { reject = no; }));
    key(row(0), "ArrowLeft");
    key(row(0), "ArrowLeft", { repeat: true });
    const reads = m.backend.logLocate.mock.calls.length;
    reject(new Error("Parent read failed"));
    await render();
    expect(reads).toBe(1);
    expect(m.toast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ description: "Parent read failed" }));
    m.backend.logLocate.mockResolvedValue({ sha: "c2000", offset: 2000 });
    m.backend.logQuery.mockResolvedValue({ commits: [commit(2000)], nextOffset: 2001, truncated: false });
    key(row(0), "ArrowLeft");
    await render();
    await render();
    expect(log().selectedSha).toBe("c2000");
    expect(m.backend.logLocate).toHaveBeenCalledTimes(2);
  });
  it("keeps filter focus while a shared parent lookup completes", async () => {
    await create(mode);
    log().commits = [{ ...commit(0), parents: ["c2000"] }, ...log().commits.slice(1)];
    await render();
    let release!: (value: any) => void;
    m.backend.logLocate.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    m.backend.logQuery.mockResolvedValue({ commits: [commit(2000)], nextOffset: 2001, truncated: false });
    key(row(0), "ArrowLeft");
    key(row(0), "ArrowLeft", { repeat: true });
    const input = wrapper.get<HTMLInputElement>('input[placeholder="log.searchPlaceholder"]').element;
    input.focus();
    release({ sha: "c2000", offset: 2000 });
    await render();
    await render();
    expect(document.activeElement).toBe(input);
    expect(log().selectedSha).toBe("c2000");
    expect(m.backend.logLocate).toHaveBeenCalledOnce();
  });
  it("keeps Tab in the viewport when the selected row is only in the render buffer", async () => {
    await create(mode);
    port.focus();
    port.scrollTop = 110;
    port.dispatchEvent(new Event("scroll"));
    await render();
    expect(row(0).tabIndex).toBe(-1);
    expect(port.tabIndex).toBe(0);
    expect(log().selectedSha).toBe("c0");
    port.scrollTop = 0;
    port.dispatchEvent(new Event("scroll"));
    await render();
    expect(row(0).tabIndex).toBe(0);
    expect(port.tabIndex).toBe(-1);
  });

  it("keeps one tab entry when the selected row is outside the rendered window", async () => {
    await create(mode);
    const input = wrapper.get<HTMLInputElement>(
      'input[placeholder="log.searchPlaceholder"]',
    ).element;
    input.focus();
    port.scrollTop = 22000;
    port.dispatchEvent(new Event("scroll"));
    await render();
    expect(log().selectedSha).toBe("c0");
    expect(wrapper.find('[data-commit-sha="c0"]').exists()).toBe(false);
    expect(port.tabIndex).toBe(0);
    expect(wrapper.findAll('[role="option"][tabindex="0"]')).toHaveLength(0);
    expect(document.activeElement).toBe(input);
    expect(port.scrollTop).toBe(22000);
    port.focus();
    key(port, "ArrowDown");
    await render();
    expect(log().selectedSha).toBe("c1");
    expect(document.activeElement).toBe(row(1));
    expect(port.tabIndex).toBe(-1);
    expect(wrapper.findAll('[role="option"][tabindex="0"]')).toHaveLength(1);
  });
  it("keeps a first-row tab entry after deliberate deselection", async () => {
    await create(mode, true);
    await log().select("c0", true);
    await render();
    expect(log().selectedSha).toBeNull();
    expect(log().selectedShas).toEqual([]);
    expect(row(0).tabIndex).toBe(0);
    expect(port.tabIndex).toBe(-1);
    expect(wrapper.findAll('[role="option"][tabindex="0"]')).toHaveLength(1);
    row(0).focus();
    key(row(0), "ArrowDown");
    await render();
    expect(log().selectedSha).toBe("c1");
    expect(document.activeElement).toBe(row(1));
  });
  it.each(["ArrowDown", "ArrowUp"])(
    "starts an empty offscreen selection with %s from the tab entry",
    async (direction) => {
      await create(mode);
      await log().select("c0", true);
      const input = wrapper.get<HTMLInputElement>(
        'input[placeholder="log.searchPlaceholder"]',
      ).element;
      input.focus();
      port.scrollTop = 22000;
      port.dispatchEvent(new Event("scroll"));
      await render();
      expect(log().selectedSha).toBeNull();
      expect(port.tabIndex).toBe(0);
      expect(document.activeElement).toBe(input);
      port.focus();
      expect(key(port, direction).defaultPrevented).toBe(true);
      await render();
      const expected = direction === "ArrowDown" ? 0 : 1999;
      expect(log().selectedSha).toBe(`c${expected}`);
      expect(document.activeElement).toBe(row(expected));
      expect(port.tabIndex).toBe(-1);
    },
  );
  it("updates its single tab entry when an outside selection becomes visible again", async () => {
    await create(mode);
    const input = wrapper.get<HTMLInputElement>(
      'input[placeholder="log.searchPlaceholder"]',
    ).element;
    input.focus();
    port.scrollTop = 22000;
    port.dispatchEvent(new Event("scroll"));
    await render();
    expect(port.tabIndex).toBe(0);
    port.scrollTop = 0;
    port.dispatchEvent(new Event("scroll"));
    await render();
    expect(port.tabIndex).toBe(-1);
    expect(row(0).tabIndex).toBe(0);
    expect(document.activeElement).toBe(input);
  });
  it("ignores modified or composing arrows at an empty container entry", async () => {
    await create(mode);
    await log().select("c0", true);
    await render();
    port.focus();
    for (const options of [
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
      { isComposing: true },
      { keyCode: 229 },
    ]) {
      expect(key(port, "ArrowDown", options).defaultPrevented).toBe(false);
      expect(key(port, "ArrowUp", options).defaultPrevented).toBe(false);
    }
    await render();
    expect(log().selectedSha).toBeNull();
    expect(document.activeElement).toBe(port);
  });
  it("does not take external focus after navigation starts at an empty entry", async () => {
    await create(mode);
    await log().select("c0", true);
    await render();
    port.focus();
    key(port, "ArrowDown");
    const input = wrapper.get<HTMLInputElement>(
      'input[placeholder="log.searchPlaceholder"]',
    ).element;
    input.focus();
    await render();
    expect(log().selectedSha).toBe("c0");
    expect(document.activeElement).toBe(input);
  });
  it("pages by the viewport, selects and focuses distant rows with bounded DOM", async () => {
    await create(mode);
    expect(key(row(0), "PageDown").defaultPrevented).toBe(true);
    await render();
    expect(log().selectedSha).toBe("c10");
    expect(document.activeElement).toBe(row(10));
    key(row(10), "PageUp");
    await render();
    expect(log().selectedSha).toBe("c0");
    key(row(0), "End");
    await render();
    expect(document.activeElement).toBe(row(1999));
    key(row(1999), "PageDown");
    await render();
    expect(log().selectedSha).toBe("c1999");
    key(row(1999), "PageUp");
    await render();
    expect(document.activeElement).toBe(row(1989));
    expect(wrapper.findAll('[role="option"]').length).toBeLessThan(80);
  });
  it("extends and contracts a page range without moving its anchor", async () => {
    await create(mode);
    key(row(0), "PageDown", { shiftKey: true });
    await render();
    expect(log().selectedShas).toEqual(Array.from({ length: 11 }, (_, i) => `c${i}`));
    key(row(10), "PageUp", { shiftKey: true });
    await render();
    expect(log().selectedShas).toEqual(["c0"]);
  });
  it.each(["ContextMenu", "F10"])(
    "opens %s for the focused selection and restores focus on Escape",
    async (name) => {
      await create(mode);
      await log().select("c1", true);
      await render();
      row(1).focus();
      const before = [...log().selectedShas];
      expect(key(row(1), name, { shiftKey: name === "F10" }).defaultPrevented).toBe(true);
      await render();
      const menu = document.querySelector<HTMLElement>('[role="menu"]');
      expect(menu).not.toBeNull();
      expect(menu!.contains(document.activeElement)).toBe(true);
      expect(log().selectedShas).toEqual(before);
      key(document.activeElement!, "Escape");
      await render();
      expect(document.querySelector('[role="menu"]')).toBeNull();
      expect(document.activeElement).toBe(row(1));
    },
  );
  it("selects an unselected keyboard menu target even while its details are pending", async () => {
    await create(mode);
    m.backend.logCommitDetails.mockImplementation(() => new Promise(() => {}));
    row(2).focus();
    key(row(2), "F10", { shiftKey: true });
    await render();
    expect(log().selectedShas).toEqual(["c2"]);
    expect(log().detailsLoading).toBe(true);
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
  });
  it("does not take focus back after the user enters a filter during navigation", async () => {
    await create(mode);
    key(row(0), "ArrowDown");
    const input = wrapper.get<HTMLInputElement>(
      'input[placeholder="log.searchPlaceholder"]',
    ).element;
    input.focus();
    await render();
    expect(log().selectedSha).toBe("c1");
    expect(document.activeElement).toBe(input);
  });
  it("ignores composing, consumed, modified and repeated menu requests", async () => {
    await create(mode);
    for (const options of [
      { isComposing: true },
      { keyCode: 229 },
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
    ]) {
      key(row(0), "PageDown", options);
      key(row(0), "F10", { shiftKey: true, ...options });
    }
    key(row(0), "F10", { shiftKey: true, repeat: true });
    const consumed = new KeyboardEvent("keydown", {
      key: "PageDown",
      bubbles: true,
      cancelable: true,
    });
    consumed.preventDefault();
    row(0).dispatchEvent(consumed);
    await render();
    expect(log().selectedSha).toBe("c0");
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
  it("keeps repeated paging responsive while details remain pending", async () => {
    await create(mode);
    m.backend.logCommitDetails.mockImplementation(() => new Promise(() => {}));
    for (let page = 0; page < 8; page++) {
      key(document.activeElement!, "PageDown", { repeat: page > 0 });
      await render();
    }
    expect(log().selectedSha).toBe("c80");
    expect(document.activeElement).toBe(row(80));
    expect(log().detailsLoading).toBe(true);
  });
  it("returns to the original commit after a background prepend recycles its button", async () => {
    await create(mode);
    const originalButton = row(0);
    key(originalButton, "F10", { shiftKey: true });
    await render();
    log().commits = [commit(-1), ...log().commits];
    await render();
    expect(row(-1)).toBe(originalButton);
    expect(log().selectedSha).toBe("c0");
    key(document.activeElement!, "Escape");
    await render();
    expect(document.activeElement).toBe(row(0));
    key(document.activeElement!, "ArrowDown");
    await render();
    expect(log().selectedSha).toBe("c1");
  });
  it("returns by SHA after a background reorder and metadata replacement", async () => {
    await create(mode);
    key(row(0), "F10", { shiftKey: true });
    await render();
    const [first, second, ...rest] = log().commits;
    log().commits = [second!, { ...first!, author: "Updated author" }, ...rest];
    await render();
    key(document.activeElement!, "Escape");
    await render();
    expect(document.activeElement).toBe(row(0));
    expect(row(0).getAttribute("aria-description")).toContain("Updated author");
  });
  it("returns by SHA when a background refresh closes the menu in the same update", async () => {
    await create(mode);
    key(row(0), "F10", { shiftKey: true });
    await render();
    log().commits = [commit(-1), ...log().commits];
    // Background loads publish the surviving selection even when its SHA is unchanged.
    log().selectedShas = [...log().selectedShas];
    await render();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    // Flat graph layout can settle after menu unmount and send focus to the port.
    expect([port, row(0)]).toContain(document.activeElement);
    key(document.activeElement!, "ArrowDown");
    await render();
    expect(log().selectedSha).toBe("c1");
    expect(document.activeElement).toBe(row(1));
  });
  it("activates the captured commit and returns focus after its DOM is recycled", async () => {
    await create(mode);
    key(row(0), "F10", { shiftKey: true });
    await render();
    log().commits = [commit(-1), ...log().commits];
    await render();
    key(document.activeElement!, "Enter");
    await render();
    expect(m.copy).toHaveBeenCalledExactlyOnceWith("c0");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(row(0));
  });
  it("returns to the list when the original commit is outside the mounted window", async () => {
    await create(mode);
    key(row(0), "F10", { shiftKey: true });
    await render();
    port.scrollTop = 2200;
    port.dispatchEvent(new Event("scroll"));
    await render();
    expect(wrapper.find('[data-commit-sha="c0"]').exists()).toBe(false);
    key(document.activeElement!, "Escape");
    await render();
    expect(document.activeElement).toBe(port);
    expect(log().selectedSha).toBe("c0");
    key(port, "ArrowDown");
    await render();
    expect(log().selectedSha).toBe("c1");
    expect(document.activeElement).toBe(row(1));
  });
  it("recovers from a removed commit with Home without selecting its recycled row", async () => {
    await create(mode);
    key(row(0), "F10", { shiftKey: true });
    await render();
    log().commits = log().commits.slice(1);
    await render();
    key(document.activeElement!, "Escape");
    await render();
    expect(document.activeElement).toBe(port);
    expect(log().selectedSha).toBe("c0");
    key(port, "Home");
    await render();
    expect(log().selectedSha).toBe("c1");
    expect(document.activeElement).toBe(row(1));
  });
  it("does not return to a row from a previous repository", async () => {
    await create(mode);
    key(row(0), "F10", { shiftKey: true });
    await render();
    m.workspace.generation++;
    await render();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
  it("keeps focus deliberately moved to the filter when a menu closes", async () => {
    await create(mode);
    key(row(0), "F10", { shiftKey: true });
    await render();
    log().commits = [commit(-1), ...log().commits];
    await render();
    const input = wrapper.get<HTMLInputElement>(
      'input[placeholder="log.searchPlaceholder"]',
    ).element;
    input.focus();
    key(document.querySelector('[role="menuitem"]')!, "Escape");
    await render();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(input);
  });
  it("does not focus rows after navigation or disposal invalidates the request", async () => {
    await create(mode);
    key(row(0), "PageDown");
    m.workspace.generation++;
    const input = wrapper.get<HTMLInputElement>(
      'input[placeholder="log.searchPlaceholder"]',
    ).element;
    input.focus();
    await render();
    expect(document.activeElement).toBe(input);
    row(10).focus();
    key(row(10), "PageDown");
    wrapper.unmount();
    await render();
    expect(document.activeElement).toBe(document.body);
  });
});

it("counts tree headings in a page and skips them in the direction of travel", async () => {
  await create("tree", true);
  key(row(0), "PageDown");
  await render();
  expect(log().selectedSha).toBe("c5");
  Object.defineProperty(port, "clientHeight", { configurable: true, value: 198 });
  key(row(5), "PageUp", { shiftKey: true });
  await render();
  expect(log().selectedSha).toBe("c0");
  expect(log().selectedShas).toEqual(Array.from({ length: 6 }, (_, i) => `c${i}`));
});
