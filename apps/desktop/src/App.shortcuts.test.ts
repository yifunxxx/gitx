import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { reactive } from "vue";
import App from "./App.vue";
import type { ActionDef } from "@/actions/types";
const state = vi.hoisted(() => ({
  layout: {} as any,
  settings: {} as any,
  workspace: {} as any,
  run: vi.fn(),
  actions: [] as ActionDef[],
}));
vi.mock("@/actions/registry", () => ({ listActions: () => state.actions }));
vi.mock("@/actions", async () => ({ ...(await import("@/actions/keymap")), runAction: state.run }));
vi.mock("@/stores/layoutStore", () => ({ useLayoutStore: () => state.layout }));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => state.settings }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => state.workspace }));
vi.mock("@/stores/consoleStore", () => ({ useConsoleStore: () => ({ append: vi.fn() }) }));
vi.mock("@/stores/updateStore", () => ({
  useUpdateStore: () => ({ startAutoChecks: vi.fn(), stopAutoChecks: vi.fn() }),
}));
vi.mock("@/composables/useRepositoryRefresh", () => ({ useRepositoryRefresh: () => {} }));
vi.mock("@/composables/useAppEvents", () => ({ useAppEvents: () => {} }));
vi.mock("@/composables/useAutoFetch", () => ({ useAutoFetch: () => {} }));
let wrapper: ReturnType<typeof shallowMount>;
let input: HTMLInputElement;
const key = (init: KeyboardEventInit, target: EventTarget = input) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};
beforeEach(async () => {
  vi.resetAllMocks();
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  const modifierState = KeyboardEvent.prototype.getModifierState;
  vi.spyOn(KeyboardEvent.prototype, "getModifierState").mockImplementation(function (
    this: KeyboardEvent,
    name,
  ) {
    return name === "AltGraph" ? false : modifierState.call(this, name);
  });
  state.actions = [
    {
      id: "File.GoToFile",
      title: "Go to File",
      defaultShortcuts: { win: ["mod+p"] },
      run: async () => {},
    },
    {
      id: "Settings",
      title: "Settings",
      defaultShortcuts: { win: ["mod+,"] },
      run: async () => {},
    },
    {
      id: "File.Save",
      title: "Save",
      defaultShortcuts: { win: ["mod+s"] },
      run: async () => {},
    },
    {
      id: "Git.Push",
      title: "Push",
      defaultShortcuts: { win: ["mod+shift+k"] },
      run: async () => {},
    },
    {
      id: "ToolWindow.ShowFile",
      title: "Show File Tool Window",
      defaultShortcuts: { win: ["alt+1"] },
      run: async () => {},
    },
    {
      id: "ToolWindow.ShowCommit",
      title: "Show Commit Tool Window",
      defaultShortcuts: { win: ["alt+0"] },
      run: async () => {},
    },
  ];
  state.settings = reactive({
    settings: { keymapOverrides: { Settings: ["mod+alt+9"] } },
    load: vi.fn(),
  });
  state.workspace = reactive({
    toplevel: null,
    folderPath: null,
    loadRecent: vi.fn(),
    detectGit: vi.fn(),
  });
  state.layout = reactive({ bottomOpen: false, activeBottomTab: "log", findActionOpen: false });
  wrapper = shallowMount(App, { attachTo: document.body });
  await flushPromises();
  input = document.createElement("input");
  document.body.append(input);
});
afterEach(() => {
  wrapper.unmount();
  input.remove();
  vi.restoreAllMocks();
});

it("honors a rebound Settings shortcut from input without keeping the old binding", () => {
  key({ key: ",", ctrlKey: true });
  expect(state.run).not.toHaveBeenCalled();
  key({ key: "9", ctrlKey: true, altKey: true });
  expect(state.run).toHaveBeenCalledOnce();
  expect(state.run.mock.calls[0]![0]).toBe("Settings");
});
it("opens file search from an editor but respects dialogs and IME", () => {
  key({ key: "p", ctrlKey: true, isComposing: true });
  expect(state.run).not.toHaveBeenCalled();
  key({ key: "p", ctrlKey: true });
  expect(state.run.mock.lastCall?.[0]).toBe("File.GoToFile");
  state.run.mockClear();
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  document.body.append(dialog);
  dialog.append(input);
  key({ key: "p", ctrlKey: true });
  expect(state.run).not.toHaveBeenCalled();
  dialog.remove();
});

it("leaves other action shortcuts to editors and dialogs", () => {
  key({ key: "K", ctrlKey: true, shiftKey: true });
  expect(state.run).not.toHaveBeenCalled();
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  document.body.append(dialog);
  key({ key: "K", ctrlKey: true, shiftKey: true }, dialog);
  expect(state.run).not.toHaveBeenCalled();
  dialog.remove();
  key({ key: "K", ctrlKey: true, shiftKey: true }, document.body);
  expect(state.run).toHaveBeenCalledOnce();
});

it("still runs File.Save from a contentEditable editor host", () => {
  const host = document.createElement("div");
  host.contentEditable = "true";
  document.body.append(host);
  key({ key: "s", ctrlKey: true }, host);
  expect(state.run).toHaveBeenCalledExactlyOnceWith(
    "File.Save",
    expect.objectContaining({ source: "shortcut" }),
  );
  host.remove();
});

it("does not fall through to Push from read-only editor text when Delete Line is disabled", () => {
  const editor = document.createElement("div");
  editor.className = "cm-editor";
  editor.innerHTML = '<div class="cm-content" contenteditable="false"></div>';
  document.body.append(editor);
  try {
    key({ key: "k", ctrlKey: true, shiftKey: true }, editor.firstElementChild!);
    expect(state.run).not.toHaveBeenCalled();
    key({ key: "s", ctrlKey: true }, editor.firstElementChild!);
    expect(state.run.mock.lastCall?.[0]).toBe("File.Save");
  } finally { editor.remove(); }
});

it("runs File and Commit tool-window shortcuts from editors while leaving dialogs modal", () => {
  key({ key: "1", altKey: true });
  key({ key: "0", altKey: true });
  expect(state.run.mock.calls.map((args) => args[0])).toEqual([
    "ToolWindow.ShowFile",
    "ToolWindow.ShowCommit",
  ]);
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  document.body.append(dialog);
  key({ key: "1", altKey: true }, dialog);
  key({ key: "0", altKey: true }, dialog);
  expect(state.run).toHaveBeenCalledTimes(2);
  dialog.remove();
});

it.each([{ repeat: true }, { isComposing: true }, { keyCode: 229 }])(
  "ignores repeated/composing global input %j",
  (flags) => {
    key({ key: "9", ctrlKey: true, altKey: true, ...flags });
    key({ key: "A", ctrlKey: true, shiftKey: true, ...flags });
    expect(state.run).not.toHaveBeenCalled();
    expect(state.layout.findActionOpen).toBe(false);
  },
);

it("does not steal consumed keys or extra-modifier variants of Find Action", () => {
  const event = new KeyboardEvent("keydown", {
    key: "A",
    ctrlKey: true,
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  event.preventDefault();
  input.dispatchEvent(event);
  key({ key: "A", ctrlKey: true, shiftKey: true, altKey: true });
  expect(state.layout.findActionOpen).toBe(false);
  key({ key: "A", ctrlKey: true, shiftKey: true });
  expect(state.layout.findActionOpen).toBe(true);
});

it("removes the global listener when the app unmounts", () => {
  wrapper.unmount();
  key({ key: "9", ctrlKey: true, altKey: true });
  expect(state.run).not.toHaveBeenCalled();
});

it("preserves terminal toggle handling with native key/code omissions", () => {
  key({ key: "`", ctrlKey: true });
  expect(state.layout.activeBottomTab).toBe("terminal");
  expect(state.layout.bottomOpen).toBe(true);
  key({ code: "Backquote", ctrlKey: true });
  expect(state.layout.bottomOpen).toBe(false);
});
