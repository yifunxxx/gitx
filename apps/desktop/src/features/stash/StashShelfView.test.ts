import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { reactive } from "vue";
import StashShelfView from "./StashShelfView.vue";

const mocks = vi.hoisted(() => ({ store: {} as any, workspace: {} as any }));
vi.mock("@/stores/stashShelfStore", () => ({ useStashShelfStore: () => mocks.store }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/composables/useConfirm", () => ({ promptDialog: vi.fn() }));
vi.mock("./StashChanges.vue", () => ({ default: { props: ["sha"], template: '<div :data-inspected="sha" />' } }));
enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  mocks.workspace = reactive({ isRepo: true, repoPath: "A", navigationToken: () => 0 });
  mocks.store = reactive({
    stashes: [
      { sha: "first", index: 0, message: "first stash" },
      { sha: "second", index: 1, message: "second stash" },
      { sha: "third", index: 2, message: "third stash" },
    ],
    shelves: [],
    deletedShelves: [],
    showDeleted: false,
    selectedDeletedShelfId: null,
    setShowDeleted: vi.fn(),
    restoreShelf: vi.fn(),
    selectedStashSha: null,
    selectedShelfId: null,
    busy: false,
    loading: false,
    error: null,
    repositoryToken: () => 0,
    get selectedStash() {
      return this.stashes.find((entry) => entry.sha === this.selectedStashSha);
    },
    stashRefOf: (s: { index: number }) => `stash@{${s.index}}`,
    refresh: vi.fn(),
    applyStash: vi.fn(),
    popStash: vi.fn(),
    dropStash: vi.fn(),
    clearStashes: vi.fn(),
    promptStash: vi.fn(),
    promptRenameShelf: vi.fn(),
    promptImportShelf: vi.fn(),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});
const create = () => mount(StashShelfView, { props: { mode: "stash" }, attachTo: document.body });

it("refreshes once when a same-path open publishes, including enabling Git", async () => {
  const session = reactive({ navigation: 0, applied: 0 });
  mocks.workspace.navigationToken = () => session.navigation;
  mocks.workspace.appliedOpenToken = () => session.applied;
  create();
  expect(mocks.store.refresh).toHaveBeenCalledTimes(1);
  session.navigation++;
  await flushPromises();
  expect(mocks.store.refresh).toHaveBeenCalledTimes(1);
  session.applied = session.navigation;
  await flushPromises();
  expect(mocks.store.refresh).toHaveBeenCalledTimes(2);
  mocks.workspace.isRepo = false;
  session.applied++;
  await flushPromises();
  expect(mocks.store.refresh).toHaveBeenCalledTimes(2);
  mocks.workspace.isRepo = true;
  session.applied++;
  await flushPromises();
  expect(mocks.store.refresh).toHaveBeenCalledTimes(3);
});

it("shows empty sections only after refresh succeeds, including recently deleted", async () => {
  mocks.store.stashes = [];
  mocks.store.showDeleted = true;
  mocks.store.loading = true;
  const wrapper = mount(StashShelfView, { props: { mode: "combined" } });
  const emptyKeys = ["stash.empty", "shelf.empty", "shelf.deletedEmpty"];
  const refresh = wrapper.get<HTMLButtonElement>(`button[aria-label="actions.refreshStatus"]`);
  expect(refresh.element.disabled).toBe(true);
  expect(wrapper.get('[role="status"]').text()).toContain("common.loading");
  for (const key of emptyKeys) expect(wrapper.text()).not.toContain(key);
  mocks.store.loading = false;
  mocks.store.error = "Read failed";
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toBe("Read failed");
  for (const key of emptyKeys) expect(wrapper.text()).not.toContain(key);
  mocks.store.refresh.mockClear();
  await refresh.trigger("click");
  expect(mocks.store.refresh).toHaveBeenCalledOnce();
  mocks.store.error = null;
  await flushPromises();
  for (const key of emptyKeys) expect(wrapper.text()).toContain(key);
});

it("reports a refresh while keeping cached stash rows mounted", async () => {
  const wrapper = create();
  const row = wrapper.get('[data-stash-sha="second"]').element;
  mocks.store.loading = true;
  await flushPromises();
  expect(wrapper.get('[role="status"]').text()).toContain("common.loading");
  expect(wrapper.get('[data-stash-sha="second"]').element).toBe(row);
});

it("keeps thousands of stashes bounded and focuses offscreen End/Home targets", async () => {
  mocks.store.stashes = Array.from({ length: 5000 }, (_, index) => ({
    sha: `stash-${index}`,
    index,
    message: `saved ${index}`,
  }));
  const wrapper = create();
  expect(wrapper.findAll('[data-entry="stash"]').length).toBeLessThan(40);
  await wrapper.get('[data-stash-sha="stash-0"]').trigger("keydown", { key: "End" });
  await flushPromises();
  expect(mocks.store.selectedStashSha).toBe("stash-4999");
  expect(document.activeElement).toBe(wrapper.get('[data-stash-sha="stash-4999"]').element);
  expect(wrapper.findAll('[data-entry="stash"]').length).toBeLessThan(40);
  await wrapper.get('[data-stash-sha="stash-4999"]').trigger("keydown", { key: "Home" });
  await flushPromises();
  expect(document.activeElement).toBe(wrapper.get('[data-stash-sha="stash-0"]').element);
});

it("selects with clicks and keyboard without applying on double click", async () => {
  const wrapper = create();
  const rows = wrapper.findAll('[data-entry="stash"]');
  await rows[0]!.trigger("click");
  await rows[0]!.trigger("dblclick");
  expect(mocks.store.selectedStashSha).toBe("first");
  expect(mocks.store.applyStash).not.toHaveBeenCalled();
  await rows[0]!.trigger("keydown", { key: "End" });
  expect(mocks.store.selectedStashSha).toBe("third");
  expect(document.activeElement).toBe(rows[2]!.element);
  await rows[2]!.trigger("keydown", { key: "ArrowUp" });
  expect(mocks.store.selectedStashSha).toBe("second");
  await rows[1]!.trigger("keydown", { key: "Home" });
  expect(mocks.store.selectedStashSha).toBe("first");
  await rows[0]!.trigger("keydown", { key: "ArrowDown" });
  expect(mocks.store.selectedStashSha).toBe("second");
});

it("right click selects its target and keeps that SHA if the list is renumbered", async () => {
  const wrapper = create();
  await wrapper
    .findAll('[data-entry="stash"]')[1]!
    .trigger("contextmenu", { clientX: 100, clientY: 100 });
  await flushPromises();
  expect(mocks.store.selectedStashSha).toBe("second");
  const firstAction = document.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
  expect(document.activeElement).toBe(firstAction);
  mocks.store.stashes.unshift({ sha: "new", index: 0, message: "new" });
  mocks.store.stashes.forEach((s: any, i: number) => {
    s.index = i;
  });
  await flushPromises();
  firstAction.click();
  await flushPromises();
  expect(mocks.store.applyStash).toHaveBeenCalledExactlyOnceWith("second", false);
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

it.each([{ key: "F10", shiftKey: true }, { key: "ContextMenu" }])(
  "opens the context menu with %j and restores focus on Escape",
  async (shortcut) => {
    const wrapper = create();
    const row = wrapper.findAll('[data-entry="stash"]')[1]!;
    await row.trigger("keydown", shortcut);
    await flushPromises();
    const buttons = document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    buttons[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(buttons[1]);
    buttons[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flushPromises();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(row.element);
  },
);

it.each(["ctrlKey", "altKey", "metaKey", "shiftKey", "isComposing"])(
  "does not consume stash row shortcuts with %s",
  async (modifier) => {
    const wrapper = create();
    const row = wrapper.findAll('[data-entry="stash"]')[1]!;
    await row.trigger("click");
    for (const key of ["Delete", "ArrowUp", "ArrowDown", "Home", "End", "ContextMenu"]) {
      const event = new KeyboardEvent("keydown", {
        key,
        [modifier]: true,
        bubbles: true,
        cancelable: true,
      });
      row.element.dispatchEvent(event);
      await flushPromises();
      expect(mocks.store.dropStash).not.toHaveBeenCalled();
      expect(mocks.store.selectedStashSha).toBe("second");
      expect(document.querySelector('[role="menu"]')).toBeNull();
      expect(event.defaultPrevented).toBe(false);
    }
    if (modifier !== "shiftKey") {
      await row.trigger("keydown", { key: "F10", shiftKey: true, [modifier]: true });
      await flushPromises();
      expect(document.querySelector('[role="menu"]')).toBeNull();
    }
  },
);

it("does not repeat destructive or menu actions and keeps handled keys local", async () => {
  const wrapper = create();
  const row = wrapper.findAll('[data-entry="stash"]')[0]!;
  for (const shortcut of [
    { key: "Delete" },
    { key: "ContextMenu" },
    { key: "F10", shiftKey: true },
  ]) {
    await row.trigger("keydown", { ...shortcut, repeat: true });
    await flushPromises();
    expect(mocks.store.dropStash).not.toHaveBeenCalled();
    expect(document.querySelector('[role="menu"]')).toBeNull();
  }
  const globalKey = vi.fn();
  window.addEventListener("keydown", globalKey);
  try {
    await row.trigger("keydown", { key: "ArrowDown" });
    expect(mocks.store.selectedStashSha).toBe("second");
    await row.trigger("keydown", { key: "Delete" });
    expect(mocks.store.dropStash).toHaveBeenCalledExactlyOnceWith("first");
    expect(globalKey).not.toHaveBeenCalled();
    await row.trigger("keydown", { key: "`", ctrlKey: true });
    expect(globalKey).toHaveBeenCalledOnce();
  } finally {
    window.removeEventListener("keydown", globalKey);
  }
});

it("passes the explicit index option and guards busy destructive actions", async () => {
  const wrapper = create();
  const row = wrapper.findAll('[data-entry="stash"]')[0]!;
  await row.trigger("click");
  await wrapper.get('input[type="checkbox"]').setValue(true);
  await wrapper
    .findAll("button")
    .find((b) => b.attributes("aria-label") === "stash.pop")!
    .trigger("click");
  expect(mocks.store.popStash).toHaveBeenCalledExactlyOnceWith("first", true);
  mocks.store.busy = true;
  await flushPromises();
  expect(wrapper.get("fieldset").attributes("disabled")).toBeDefined();
  await row.trigger("keydown", { key: "Delete" });
  expect(mocks.store.dropStash).not.toHaveBeenCalled();
  await row.trigger("contextmenu");
  expect(document.querySelector('[role="menu"]')).toBeNull();
  mocks.store.busy = false;
  await row.trigger("keydown", { key: "Delete" });
  expect(mocks.store.dropStash).toHaveBeenCalledExactlyOnceWith("first");
});

it("discards menu actions after navigation starts or their target disappears", async () => {
  let navigation = 0;
  mocks.workspace.navigationToken = () => navigation;
  const wrapper = create();
  const row = wrapper.findAll('[data-entry="stash"]')[0]!;
  await row.trigger("contextmenu");
  await flushPromises();
  navigation++;
  document.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click();
  expect(mocks.store.applyStash).not.toHaveBeenCalled();
  await row.trigger("contextmenu");
  await flushPromises();
  mocks.store.stashes = mocks.store.stashes.slice(1);
  await flushPromises();
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

it("keeps applied shelves by default and makes removal an explicit option", async () => {
  mocks.store.shelves = [{ id: "saved", message: "saved shelf", paths: ["a.txt"] }];
  mocks.store.selectedShelfId = "saved";
  mocks.store.promptUnshelve = vi.fn();
  const wrapper = mount(StashShelfView, { props: { mode: "shelf" } });
  const apply = wrapper.findAll("button").find((b) => b.text() === "shelf.unshelve")!;
  await apply.trigger("click");
  expect(mocks.store.promptUnshelve).toHaveBeenLastCalledWith("saved", false);
  await wrapper.get('input[type="checkbox"]').setValue(true);
  await apply.trigger("click");
  expect(mocks.store.promptUnshelve).toHaveBeenLastCalledWith("saved", true);
  mocks.store.busy = true;
  await flushPromises();
  expect(wrapper.get("fieldset").attributes("disabled")).toBeDefined();
});

it("passes the selected Shelf identity to the guarded rename dialog", async () => {
  mocks.store.shelves = [{ id: "saved", message: "saved shelf", paths: ["a.txt"] }];
  mocks.store.selectedShelfId = "saved";
  const wrapper = mount(StashShelfView, { props: { mode: "shelf" } });
  await wrapper
    .findAll("button")
    .find((b) => b.text() === "shelf.rename")!
    .trigger("click");
  expect(mocks.store.promptRenameShelf).toHaveBeenCalledExactlyOnceWith("saved");
});

it("exposes import in Shelf views and disables it while busy or outside a repository", async () => {
  const wrapper = mount(StashShelfView, { props: { mode: "shelf" } });
  const button = () => wrapper.findAll("button").find((b) => b.text() === "shelf.importPatch");
  await button()!.trigger("click");
  expect(mocks.store.promptImportShelf).toHaveBeenCalledOnce();
  mocks.store.busy = true;
  await flushPromises();
  expect(button()!.attributes("disabled")).toBeDefined();
  mocks.store.busy = false;
  mocks.workspace.isRepo = false;
  await flushPromises();
  expect(button()!.attributes("disabled")).toBeDefined();
  await wrapper.setProps({ mode: "stash" });
  expect(button()).toBeUndefined();
  await wrapper.setProps({ mode: "combined" });
  expect(button()).toBeDefined();
});
