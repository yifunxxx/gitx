import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { reactive } from "vue";
import BranchesPane from "./BranchesPane.vue";
import BranchesPopup from "./BranchesPopup.vue";
import VirtualList from "@/components/common/VirtualList.vue";
import type { BranchListHandle } from "./useBranchListKeyboard";
import { i18n } from "@/i18n";

const mocks = vi.hoisted(() => ({ branches: {} as any, workspace: {} as any, log: {} as any }));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => mocks.branches }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => ({ settings: { git: {} } }) }));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => ({ refresh: vi.fn() }) }));
vi.mock("@/stores/logStore", () => ({ useLogStore: () => mocks.log }));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => ({}) }));
vi.mock("@/stores/syncStore", () => ({ useSyncStore: () => ({}) }));
vi.mock("@/actions", () => ({ runAction: vi.fn() }));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn() }));

const entry = (name: string, kind = "localBranch") => ({
  name,
  fullName: `refs/${kind === "tag" ? "tags" : kind === "remoteBranch" ? "remotes" : "heads"}/${name}`,
  kind,
  isHead: name === "main",
  isFavorite: false,
});
let wrapper: VueWrapper;
let outside: HTMLButtonElement;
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
  i18n.global.locale.value = "en";
  mocks.workspace = reactive({
    repoPath: "A",
    repoId: "A",
    isRepo: true,
    generation: 0,
    navigationToken() {
      return this.generation;
    },
  });
  mocks.branches = reactive({
    filteredLocal: [entry("feature/a"), entry("feature/b"), entry("main")],
    filteredRemote: [entry("origin/main", "remoteBranch")],
    filteredTags: [entry("v1", "tag")],
    refs: { local: [entry("feature/a"), entry("feature/b"), entry("main")], recent: [] },
    popupOpen: true,
    search: "",
    refresh: vi.fn(),
    checkout: vi.fn().mockResolvedValue(false),
    toggleFavorite: vi.fn(),
    closePopup: vi.fn(() => {
      mocks.branches.popupOpen = false;
      mocks.branches.search = "";
    }),
  });
  mocks.log = {
    filters: { revisions: [] },
    setRevisions: vi.fn(),
    applyFilters: vi.fn(),
    load: vi.fn(),
  };
  outside = document.createElement("button");
  outside.textContent = "Outside";
  document.body.append(outside);
});
afterEach(() => {
  wrapper?.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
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
function button(name: string) {
  return wrapper.get<HTMLButtonElement>(`button[aria-label="${name}"]`).element;
}
const activeName = () => document.activeElement?.getAttribute("aria-label");
async function create(component: typeof BranchesPane | typeof BranchesPopup) {
  wrapper = mount(component, { attachTo: document.body, global: { plugins: [i18n] } });
  await flushPromises();
  const port = (wrapper.findComponent(VirtualList).vm as unknown as BranchListHandle).el!;
  Object.defineProperty(port, "clientHeight", { configurable: true, value: 280 });
  return port;
}

describe.each([
  ["pane", BranchesPane],
  ["popup", BranchesPopup],
] as const)("%s branch list keyboard", (kind, component) => {
  it("enters results from search and skips folders and headers", async () => {
    await create(component);
    const search = wrapper.get<HTMLInputElement>("input").element;
    expect(search.getAttribute("aria-label")).toBe(
      kind === "popup" ? "Search branches and actions…" : "Search branches…",
    );
    search.focus();
    key(search, "ArrowDown");
    await flushPromises();
    expect(activeName()).toBe(kind === "pane" ? "main" : "feature/a");
    key(document.activeElement!, "ArrowDown");
    await flushPromises();
    expect(activeName()).toBe(kind === "pane" ? "feature/a" : "feature/b");
    key(document.activeElement!, "ArrowUp");
    await flushPromises();
    expect(activeName()).toBe(kind === "pane" ? "main" : "feature/a");
    expect(mocks.log.applyFilters).not.toHaveBeenCalled();
    expect(mocks.branches.checkout).not.toHaveBeenCalled();
    expect(mocks.branches.toggleFavorite).not.toHaveBeenCalled();
  });
  it("enters the last result from search with Up", async () => {
    await create(component);
    const search = wrapper.get<HTMLInputElement>("input").element;
    search.focus();
    key(search, "ArrowUp");
    await flushPromises();
    expect(activeName()).toBe("v1");
  });
  it("moves to Home/End and clamps at both boundaries", async () => {
    await create(component);
    button("main").focus();
    key(document.activeElement!, "End");
    await flushPromises();
    expect(activeName()).toBe("v1");
    key(document.activeElement!, "ArrowDown");
    await flushPromises();
    expect(activeName()).toBe("v1");
    key(document.activeElement!, "Home");
    await flushPromises();
    expect(activeName()).toBe(kind === "pane" ? "main" : "feature/a");
    key(document.activeElement!, "ArrowUp");
    await flushPromises();
    expect(activeName()).toBe(kind === "pane" ? "main" : "feature/a");
  });
  it("keeps recent, local, remote and tag identities distinct", async () => {
    mocks.branches.filteredLocal = [entry("same")];
    mocks.branches.filteredRemote = [entry("origin/same", "remoteBranch")];
    mocks.branches.filteredTags = [entry("same", "tag")];
    mocks.branches.refs.recent = ["same"];
    await create(component);
    wrapper.get<HTMLInputElement>("input").element.focus();
    key(document.activeElement!, "ArrowDown");
    await flushPromises();
    const keys: string[] = [];
    for (let i = 0; i < (kind === "popup" ? 4 : 3); i++) {
      keys.push(
        (document.activeElement!.closest("[data-branch-key]") as HTMLElement)?.dataset.branchKey ??
          "missing",
      );
      key(document.activeElement!, "ArrowDown");
      await flushPromises();
    }
    expect(new Set(keys).size).toBe(kind === "popup" ? 4 : 3);
    expect(keys.at(-1)).toBe("tags:refs/tags/same");
  });
  it("pages through the complete virtual list and preserves bounded rendering", async () => {
    mocks.branches.filteredLocal = Array.from({ length: 2000 }, (_, i) =>
      entry(`local/${i.toString().padStart(4, "0")}`),
    );
    mocks.branches.filteredRemote = Array.from({ length: 2000 }, (_, i) =>
      entry(`origin/${i.toString().padStart(4, "0")}`, "remoteBranch"),
    );
    mocks.branches.filteredTags = Array.from({ length: 2000 }, (_, i) =>
      entry(`v${i.toString().padStart(4, "0")}`, "tag"),
    );
    const port = await create(component);
    button("local/0000").focus();
    key(document.activeElement!, "PageDown");
    await flushPromises();
    expect(activeName()).toBe("local/0010");
    key(document.activeElement!, "PageUp");
    await flushPromises();
    expect(activeName()).toBe("local/0000");
    key(document.activeElement!, "End");
    await flushPromises();
    expect(activeName()).toBe(kind === "pane" ? "v0000" : "v1999");
    expect(port.scrollTop).toBeGreaterThan(160000);
    expect(wrapper.get("[data-vl-window]").element.childElementCount).toBeLessThan(60);
    key(document.activeElement!, "Home");
    await flushPromises();
    expect(activeName()).toBe("local/0000");
  });
  it("advances repeated navigation without losing pending steps", async () => {
    await create(component);
    const start = button("feature/a");
    start.focus();
    key(start, "ArrowDown");
    key(start, "ArrowDown", { repeat: true });
    await flushPromises();
    expect(activeName()).toBe(kind === "pane" ? "origin/main" : "main");
    expect(mocks.branches.checkout).not.toHaveBeenCalled();
  });
  it("counts folder rows in the page distance", async () => {
    mocks.branches.filteredLocal = Array.from({ length: 30 }, (_, index) =>
      entry(`folder${index.toString().padStart(2, "0")}/branch`));
    await create(component);
    button("folder00/branch").focus();
    key(document.activeElement!, "PageDown");
    await flushPromises();
    expect(activeName()).toBe("folder05/branch");
    key(document.activeElement!, "PageUp");
    await flushPromises();
    expect(activeName()).toBe("folder00/branch");
  });
  it.each([{ key: "F10", shiftKey: true }, { key: "ContextMenu" }])(
    "opens the exact branch menu with %j",
    async (keys) => {
      await create(component);
      button("feature/b").focus();
      const event = key(document.activeElement!, keys.key, keys);
      await flushPromises();
      expect(event.defaultPrevented).toBe(true);
      const menu = document.querySelector('[role="menu"]');
      expect(menu).not.toBeNull();
      expect(menu?.textContent).toContain("feature/b");
      key(document.activeElement!, "Escape");
      await flushPromises();
      expect(document.querySelector('[role="menu"]')).toBeNull();
      expect(activeName()).toBe("feature/b");
      expect(mocks.branches.checkout).not.toHaveBeenCalled();
      expect(mocks.log.applyFilters).not.toHaveBeenCalled();
    },
  );
  it.each(["composing", "legacy-ime", "consumed", "ctrl", "alt", "shift", "meta"])(
    "ignores %s navigation",
    async (guard) => {
      await create(component);
      const start = button("feature/a");
      start.focus();
      const event = new KeyboardEvent("keydown", {
        key: "ArrowDown",
        bubbles: true,
        cancelable: true,
        isComposing: guard === "composing",
        ctrlKey: guard === "ctrl",
        altKey: guard === "alt",
        shiftKey: guard === "shift",
        metaKey: guard === "meta",
      });
      if (guard === "legacy-ime") Object.defineProperty(event, "keyCode", { value: 229 });
      if (guard === "consumed") event.preventDefault();
      start.dispatchEvent(event);
      await flushPromises();
      expect(document.activeElement).toBe(start);
    },
  );
  it("leaves Home/End and modified arrows to the search field", async () => {
    await create(component);
    const search = wrapper.get<HTMLInputElement>("input").element;
    search.focus();
    for (const name of ["Home", "End", "PageDown", "PageUp"]) {
      expect(key(search, name).defaultPrevented).toBe(false);
      await flushPromises();
      expect(document.activeElement).toBe(search);
    }
    expect(key(search, "ArrowDown", { ctrlKey: true }).defaultPrevented).toBe(false);
  });
  it("keeps search focus when the result is empty", async () => {
    mocks.branches.filteredLocal = [];
    mocks.branches.filteredRemote = [];
    mocks.branches.filteredTags = [];
    await create(component);
    const search = wrapper.get<HTMLInputElement>("input").element;
    search.focus();
    key(search, "ArrowDown");
    await flushPromises();
    expect(document.activeElement).toBe(search);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
  it.each(["outside-focus", "filter", "navigation", "unmount"])(
    "cancels pending navigation after %s",
    async (reason) => {
      await create(component);
      button("feature/a").focus();
      key(document.activeElement!, "ArrowDown");
      if (reason === "outside-focus") outside.focus();
      else if (reason === "filter") {
        mocks.branches.filteredLocal = [entry("different")];
        outside.focus();
      } else if (reason === "navigation") {
        ++mocks.workspace.generation;
        outside.focus();
      } else {
        wrapper.unmount();
        outside.focus();
      }
      await flushPromises();
      expect(document.activeElement).toBe(outside);
      expect(mocks.branches.checkout).not.toHaveBeenCalled();
    },
  );
  it("does not dispatch actions or change favorite when navigating from a star", async () => {
    await create(component);
    const star = wrapper.get<HTMLButtonElement>(
      'button[aria-label="Toggle favorite branch feature/a"]',
    ).element;
    star.focus();
    key(star, "ArrowDown");
    await flushPromises();
    expect(activeName()).toBe("feature/b");
    expect(mocks.branches.toggleFavorite).not.toHaveBeenCalled();
    expect(mocks.branches.checkout).not.toHaveBeenCalled();
  });
  it("resumes navigation from the scrollport after a focused row is recycled", async () => {
    mocks.branches.filteredLocal = Array.from({ length: 300 }, (_, i) =>
      entry(`b${i.toString().padStart(3, "0")}`),
    );
    const port = await create(component);
    button("b000").focus();
    (wrapper.findComponent(VirtualList).vm as unknown as BranchListHandle).scrollToIndex(250);
    await flushPromises();
    expect(document.activeElement).toBe(port);
    key(port, "ArrowDown");
    await flushPromises();
    expect(activeName()).toBe("b001");
  });
  it("does not reopen a menu for a repeated menu key", async () => {
    await create(component);
    button("feature/a").focus();
    key(document.activeElement!, "F10", { shiftKey: true, repeat: true });
    await flushPromises();
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
  it("does not execute an old keyboard-menu request after filtering", async () => {
    await create(component);
    button("feature/a").focus();
    key(document.activeElement!, "ContextMenu");
    mocks.branches.filteredLocal = [entry("new")];
    await flushPromises();
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
  it("retains the focused reference after data objects refresh without reordering", async () => {
    await create(component);
    button("feature/b").focus();
    mocks.branches.filteredLocal = [entry("feature/a"), entry("feature/b"), entry("main")];
    await flushPromises();
    key(document.activeElement!, "ArrowDown");
    await flushPromises();
    expect(activeName()).toBe(kind === "pane" ? "origin/main" : "main");
  });
  it("leaves an empty menu command inert after the focused reference disappears", async () => {
    const port = await create(component);
    button("feature/b").focus();
    mocks.branches.filteredLocal = [];
    mocks.branches.filteredRemote = [];
    mocks.branches.filteredTags = [];
    await flushPromises();
    port.focus();
    key(port, "ContextMenu");
    await flushPromises();
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
});
