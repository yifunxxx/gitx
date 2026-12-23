import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { reactive } from "vue";
import BranchesPopup from "./BranchesPopup.vue";
import DialogHost from "@/components/common/DialogHost.vue";
import { closeDialog, useDialogStack } from "@/composables/useDialog";
import { useBranchesStore } from "@/stores/branchesStore";
import { i18n } from "@/i18n";
import { runAction } from "@/actions";

const mocks = vi.hoisted(() => ({
  ws: {} as any,
  backend: { refsList: vi.fn(), remoteList: vi.fn(), fetchRun: vi.fn(), branchCheckout: vi.fn(), compareBranches: vi.fn() },
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks.backend }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.ws }));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => ({ settings: { git: {} } }) }));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => ({ refresh: vi.fn() }) }));
vi.mock("@/stores/logStore", () => ({ useLogStore: () => ({ load: vi.fn() }) }));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => ({}) }));
vi.mock("@/stores/syncStore", () => ({ useSyncStore: () => ({}) }));
vi.mock("@/actions", () => ({ runAction: vi.fn() }));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn(), dismissToast: vi.fn() }));

let pinia: ReturnType<typeof createPinia>;
let popup: ReturnType<typeof mount>;
let host: ReturnType<typeof mount>;
let opener: HTMLButtonElement;
let outside: HTMLButtonElement;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  pinia = createPinia();
  setActivePinia(pinia);
  i18n.global.locale.value = "en";
  mocks.ws = reactive({
    repoPath: "A",
    repoId: "A",
    toplevel: "A",
    gitDir: "A/.git",
    isRepo: true,
    generation: 0,
    navigationToken() {
      return this.generation;
    },
  });
  mocks.backend.refsList.mockResolvedValue({
    local: ["main", "topic"].map((name) => ({
      name,
      fullName: `refs/heads/${name}`,
      kind: "localBranch",
      isHead: name === "main",
      upstream: name === "main" ? "origin/main" : null,
      ahead: name === "main" ? 2 : null,
    })),
    remote: [],
    tags: [],
    recent: [],
    current: "main",
    detached: false,
  });
  mocks.backend.remoteList.mockResolvedValue([]);
  opener = document.createElement("button");
  opener.textContent = "Branches";
  opener.id = "gitx-branch-picker";
  vi.spyOn(opener, "getBoundingClientRect").mockReturnValue({ left: 112, bottom: 35 } as DOMRect);
  outside = document.createElement("button");
  outside.textContent = "Other action";
  document.body.append(opener, outside);
  // Mount the real host first, as App.vue does, to expose focus-transfer order.
  host = mount(DialogHost, { attachTo: document.body, global: { plugins: [i18n] } });
  popup = mount(BranchesPopup, { attachTo: document.body, global: { plugins: [i18n] } });
});
afterEach(() => {
  popup.unmount();
  host.unmount();
  disposePinia(pinia);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
async function open() {
  opener.focus();
  useBranchesStore().openPopup();
  await flushPromises();
  return popup.get("input");
}
function key(target: Element, name: string, kind = "normal", shiftKey = false) {
  const event = new KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
    isComposing: kind === "composing",
    repeat: kind === "repeat",
    shiftKey,
  });
  if (kind === "legacy-ime") Object.defineProperty(event, "keyCode", { value: 229 });
  if (kind === "consumed") event.preventDefault();
  target.dispatchEvent(event);
  return event;
}
it("shows fetch feedback from the click through the final refs refresh", async () => {
  await open();
  const store = useBranchesStore();
  const button = popup.get<HTMLButtonElement>('button[aria-label="Fetch"]');
  let finishRead!: () => void;
  mocks.backend.remoteList.mockImplementationOnce(() => new Promise(resolve => { finishRead = () => resolve([]); }));
  const read = store.refresh();
  await flushPromises();
  expect(button.element.disabled).toBe(false);
  expect(button.get("svg").attributes("class")).not.toContain("animate-spin");
  finishRead();
  await read;

  let finishFetch!: () => void;
  mocks.backend.fetchRun.mockImplementationOnce(() => new Promise<void>(resolve => { finishFetch = resolve; }));
  mocks.backend.remoteList.mockImplementationOnce(() => new Promise(resolve => { finishRead = () => resolve([]); }));
  button.element.click();
  await flushPromises();
  expect(button.element.disabled).toBe(true);
  expect(button.attributes("aria-busy")).toBe("true");
  expect(button.attributes("aria-label")).toBe("Fetching…");
  expect(button.text()).toBe("Fetching…");
  button.element.click();
  expect(mocks.backend.fetchRun).toHaveBeenCalledOnce();
  finishFetch();
  await flushPromises();
  expect(button.element.disabled).toBe(true);
  finishRead();
  await flushPromises();
  expect(button.element.disabled).toBe(false);
  expect(button.attributes("aria-busy")).toBe("false");
  expect(button.attributes("aria-label")).toBe("Fetch");
});

describe("branch popup keyboard session", () => {
  it.each(["composing", "legacy-ime", "repeat", "consumed"])(
    "keeps the search on %s Escape",
    async (kind) => {
      const input = await open();
      await input.setValue("topic");
      key(input.element, "Escape", kind);
      await flushPromises();
      expect(useBranchesStore().popupOpen).toBe(true);
      expect(useBranchesStore().search).toBe("topic");
      expect(popup.find('[role="dialog"]').exists()).toBe(true);
      const ordinary = key(input.element, "Escape");
      await flushPromises();
      expect(ordinary.defaultPrevented).toBe(true);
      expect(useBranchesStore().popupOpen).toBe(false);
      expect(useBranchesStore().search).toBe("");
    },
  );
  it("consumes ordinary Escape and closes once", async () => {
    const input = await open();
    const close = vi.spyOn(useBranchesStore(), "closePopup");
    const outer = vi.fn();
    document.body.addEventListener("keydown", outer);
    try {
      const event = key(input.element, "Escape");
      await flushPromises();
      expect(event.defaultPrevented).toBe(true);
      expect(close).toHaveBeenCalledOnce();
      expect(outer).not.toHaveBeenCalled();
    } finally {
      document.body.removeEventListener("keydown", outer);
    }
  });
  it("focuses search on each open and restores the opener on close", async () => {
    for (let i = 0; i < 2; i++) {
      const input = await open();
      expect(document.activeElement).toBe(input.element);
      key(input.element, "Escape");
      await flushPromises();
      expect(document.activeElement).toBe(opener);
    }
  });
  it("wraps Tab and Shift+Tab at visible enabled controls", async () => {
    const input = await open();
    const last = popup.get<HTMLButtonElement>('button[aria-label="Actions for topic"]').element;
    input.element.focus();
    expect(key(input.element, "Tab", "normal", true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
    expect(key(last, "Tab").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input.element);
    expect(key(input.element, "Tab").defaultPrevented).toBe(false);
  });
  it.each(["composing", "legacy-ime", "consumed"])("does not trap %s Tab", async (kind) => {
    const input = await open();
    input.element.focus();
    const event = key(input.element, "Tab", kind, true);
    expect(document.activeElement).toBe(input.element);
    expect(event.defaultPrevented).toBe(kind === "consumed");
  });
  it("only closes the nested context menu on Escape", async () => {
    await open();
    const branch = popup.get<HTMLButtonElement>('button[aria-label="topic"]');
    branch.element.focus();
    await branch.trigger("contextmenu", { clientX: 50, clientY: 50 });
    await flushPromises();
    const menu = document.querySelector('[role="menu"]')!;
    expect(menu).not.toBeNull();
    key(menu.querySelector("button")!, "Escape");
    await flushPromises();
    expect(useBranchesStore().popupOpen).toBe(true);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(branch.element);
  });
  it("does not resurrect a context menu after closing and reopening", async () => {
    await open();
    await popup.get<HTMLButtonElement>('button[aria-label="topic"]').trigger("contextmenu");
    await flushPromises();
    useBranchesStore().closePopup();
    await flushPromises();
    await open();
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
  it("hands focus from popup to a new dialog and back to the original opener", async () => {
    await open();
    const create = popup.findAll<HTMLButtonElement>("button").find((button) => button.text() === "New Branch…")!;
    expect(create).toBeDefined();
    create.element.focus();
    await create.trigger("click");
    await flushPromises();
    expect(useDialogStack().value).toHaveLength(1);
    expect(useBranchesStore().popupOpen).toBe(false);
    expect(host.element.contains(document.activeElement)).toBe(true);
    closeDialog(null);
    await flushPromises();
    expect(document.activeElement).toBe(opener);
  });
  it("hands focus from a nested menu to a new dialog and back to the opener", async () => {
    await open();
    const branch = popup.get<HTMLButtonElement>('button[aria-label="topic"]');
    branch.element.focus();
    await branch.trigger("contextmenu");
    await flushPromises();
    const rename = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="menu"] button'),
    ).find((button) => button.textContent?.includes("Rename"))!;
    rename.focus();
    rename.click();
    await flushPromises();
    expect(useDialogStack().value).toHaveLength(1);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(host.element.contains(document.activeElement)).toBe(true);
    closeDialog(null);
    await flushPromises();
    expect(document.activeElement).toBe(opener);
  });
  it("cleans a focused nested menu before closing the popup", async () => {
    await open();
    const branch = popup.get<HTMLButtonElement>('button[aria-label="topic"]');
    branch.element.focus();
    await branch.trigger("contextmenu");
    await flushPromises();
    expect(document.activeElement?.closest('[role="menu"]')).not.toBeNull();
    useBranchesStore().closePopup();
    await flushPromises();
    expect(document.activeElement).toBe(opener);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
  it("restores focus and clears search when clicking the backdrop", async () => {
    const input = await open();
    await input.setValue("topic");
    await popup.get('[role="dialog"]').trigger("click");
    expect(useBranchesStore().popupOpen).toBe(true);
    await popup.trigger("click");
    await flushPromises();
    expect(useBranchesStore().popupOpen).toBe(false);
    expect(useBranchesStore().search).toBe("");
    expect(document.activeElement).toBe(opener);
  });
  it("wraps safely with no matching branch rows", async () => {
    const input = await open();
    await input.setValue("does-not-exist");
    const last = popup
      .findAll<HTMLButtonElement>("button")
      .filter((button) => !button.attributes("disabled"))
      .at(-1)!;
    last.element.focus();
    key(last.element, "Tab");
    expect(document.activeElement).toBe(input.element);
  });
  it("does not steal an intervening focus while opening", async () => {
    opener.focus();
    useBranchesStore().openPopup();
    outside.focus();
    await flushPromises();
    expect(document.activeElement).toBe(outside);
  });
  it("does not steal focus on close after the user moved outside", async () => {
    await open();
    outside.focus();
    useBranchesStore().closePopup();
    await flushPromises();
    expect(document.activeElement).toBe(outside);
  });
  it("cancels a pending focus on immediate close", async () => {
    opener.focus();
    useBranchesStore().openPopup();
    useBranchesStore().closePopup();
    outside.focus();
    await flushPromises();
    expect(document.activeElement).toBe(outside);
    expect(popup.find("input").exists()).toBe(false);
  });
  it("restores focus when the popup is unmounted", async () => {
    const input = await open();
    input.element.focus();
    popup.unmount();
    await flushPromises();
    expect(document.activeElement).toBe(opener);
  });
  it("does not focus a removed opener", async () => {
    const input = await open();
    input.element.focus();
    opener.remove();
    const focus = vi.spyOn(opener, "focus");
    useBranchesStore().closePopup();
    await flushPromises();
    expect(focus).not.toHaveBeenCalled();
  });
  it.each(["hidden", "disabled"])("does not restore a %s opener", async (kind) => {
    const input = await open();
    input.element.focus();
    if (kind === "hidden") opener.hidden = true;
    else opener.disabled = true;
    const focus = vi.spyOn(opener, "focus");
    useBranchesStore().closePopup();
    await flushPromises();
    expect(focus).not.toHaveBeenCalled();
  });
  it("closes the popup and menu when repository navigation invalidates them", async () => {
    await open();
    await popup.get<HTMLButtonElement>('button[aria-label="topic"]').trigger("contextmenu");
    await flushPromises();
    ++mocks.ws.generation;
    await flushPromises();
    expect(useBranchesStore().popupOpen).toBe(false);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
});


it("anchors to the toolbar and filters commands alongside refs", async () => {
  const input = await open();
  expect(popup.get('[role="dialog"]').attributes("style")).toContain("112px");
  expect(popup.get('[role="dialog"]').attributes("style")).toContain("39px");
  const current = popup.get('[data-branch-target][aria-current="true"]');
  expect(current.text()).toContain("origin/main");
  expect(current.get('[data-sync-direction="outgoing"]').text()).toBe("2");
  await input.setValue("worktree");
  expect(popup.find("[data-branch-target]").exists()).toBe(false);
  expect(popup.text()).not.toContain("Update Project…");
  const command = popup.findAll("button").find((button) => button.text().includes("Worktree"))!;
  await command.trigger("click");
  expect(runAction).toHaveBeenCalledWith("Git.CreateNewWorkingTree", expect.objectContaining({ repoIds: ["A"] }));
});

it("opens the row's action menu separately from checkout", async () => {
  await open();
  const actions = popup.get<HTMLButtonElement>('button[aria-label="Actions for topic"]');
  actions.element.focus();
  await actions.trigger("click");
  await flushPromises();
  expect(document.querySelector('[role="menu"]')?.textContent).toContain("Checkout");
  expect(mocks.backend.branchCheckout).not.toHaveBeenCalled();
  key(document.activeElement!, "Escape");
  await flushPromises();
  expect(document.activeElement).toBe(actions.element);
});

it.each(["main", "topic"])("opens actions from the %s branch name and checks out only on command", async (name) => {
  await open();
  mocks.backend.branchCheckout.mockResolvedValue(undefined);
  const row = popup.get<HTMLButtonElement>(`[data-branch-target][aria-label="${name}"]`);
  row.element.focus();
  await row.trigger("click", { detail: 1 });
  await row.trigger("click", { detail: 2 });
  await flushPromises();
  expect(mocks.backend.branchCheckout).not.toHaveBeenCalled();
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  key(document.activeElement!, "Escape");
  await flushPromises();
  expect(document.activeElement).toBe(row.element);
  expect(key(row.element, "ArrowRight").defaultPrevented).toBe(true);
  await flushPromises();
  const checkout = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    .find((item) => item.textContent?.trim() === "Checkout");
  expect(checkout).toBeDefined();
  expect(mocks.backend.branchCheckout).not.toHaveBeenCalled();
  if (name === "topic") {
    checkout!.click();
    await flushPromises();
    expect(mocks.backend.branchCheckout).toHaveBeenCalledTimes(1);
  }
});

it("compares the current branch with its upstream using the existing comparison dialog", async () => {
  mocks.backend.compareBranches.mockResolvedValue({ leftOnly: [], rightOnly: [] });
  await open();
  await popup.findAll("button").find((button) => button.text().includes("Incoming and Outgoing"))!.trigger("click");
  await flushPromises();
  expect(mocks.backend.compareBranches).toHaveBeenCalledWith({ path: "A", left: "refs/heads/main", right: "origin/main" });
  closeDialog(null);
  await flushPromises();
  expect(document.activeElement).toBe(opener);
});

it("warns about detached HEAD and submits a revision through the tracked checkout path", async () => {
  mocks.backend.branchCheckout.mockResolvedValue(null);
  await open();
  await popup.findAll("button").find((button) => button.text().includes("Checkout Tag or Revision"))!.trigger("click");
  await flushPromises();
  expect(host.text()).toContain("detaches HEAD");
  const submit = host.get<HTMLButtonElement>("button[type=submit]");
  const revision = host.get("input");
  await revision.setValue("--force");
  expect(submit.element.disabled).toBe(true);
  await revision.setValue(" HEAD~1 ");
  expect(submit.element.disabled).toBe(false);
  await host.get("form").trigger("submit");
  await flushPromises();
  expect(mocks.backend.branchCheckout).toHaveBeenCalledWith({ path: "A", target: "HEAD~1", mode: "revision" });
});
