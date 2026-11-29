import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import TerminalView from "./TerminalView.vue";
import { terminalDirectoryRequests } from "./terminalDirectoryRequest";

const mocks = vi.hoisted(() => ({
  size: { cols: 80, rows: 24 } as { cols: number; rows: number } | undefined,
  terminals: [] as any[],
  commands: {
    terminalOpen: vi.fn(),
    terminalRead: vi.fn(),
    terminalWrite: vi.fn(),
    terminalResize: vi.fn(),
    terminalClose: vi.fn(),
  },
}));
vi.mock("@/lib/backend/bindings", () => ({ commands: mocks.commands }));
vi.mock("@/stores/workspaceStore", () => ({
  useWorkspaceStore: () => ({ repoPath: "C:/fixture", navigationToken: () => 0 }),
}));
vi.mock("@/lib/utils", () => ({ isTauri: () => true }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    terminal: any;
    activate(terminal: any) {
      this.terminal = terminal;
    }
    proposeDimensions() {
      return mocks.size;
    }
    fit() {
      if (mocks.size) this.terminal.resize(mocks.size.cols, mocks.size.rows);
    }
  },
}));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    options: any;
    constructor(options: any) {
      this.options = options;
      mocks.terminals.push(this);
    }
    resize(cols: number, rows: number) {
      this.cols = cols;
      this.rows = rows;
    }
    loadAddon(addon: any) {
      addon.activate(this);
    }
    open() {}
    focus() {}
    dispose() {}
    attachCustomKeyEventHandler() {}
    onData() {
      return { dispose() {} };
    }
    write(_data: Uint8Array, done: () => void) {
      done();
    }
  },
}));

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.resetAllMocks();
  mocks.size = { cols: 80, rows: 24 };
  mocks.terminals.length = 0;
  terminalDirectoryRequests.value = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1280);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(720);
  mocks.commands.terminalOpen.mockImplementation(async (req) => {
    if (req.cols > 500 || req.rows > 300) throw new Error("Invalid terminal size");
    return {
      id: `pty-${mocks.commands.terminalOpen.mock.calls.length}`,
      cwd: req.cwd,
      shell: "Shell",
    };
  });
  mocks.commands.terminalRead.mockImplementation(() => new Promise(() => {}));
  mocks.commands.terminalResize.mockResolvedValue(null);
  mocks.commands.terminalClose.mockResolvedValue(null);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  [640, 24, 500, 24],
  [80, 360, 80, 300],
  [640, 360, 500, 300],
  [120, 40, 120, 40],
])(
  "opens a %sx%s layout with matching display and PTY dimensions",
  async (cols, rows, expectedCols, expectedRows) => {
    mocks.size = { cols, rows };
    const wrapper = mount(TerminalView, { props: { visible: true } });
    await flushPromises();
    expect(mocks.commands.terminalOpen).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ cols: expectedCols, rows: expectedRows }),
    );
    expect(mocks.terminals[0]).toMatchObject({ cols: expectedCols, rows: expectedRows });
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  },
);

it("keeps both terminal sessions in sync through large and small layouts", async () => {
  const wrapper = mount(TerminalView, { props: { visible: true } });
  await flushPromises();
  await wrapper.get('[aria-label="terminal.new"]').trigger("click");
  await flushPromises();
  mocks.size = { cols: 640, rows: 360 };
  await wrapper.findAll('[role="tab"]')[0]!.trigger("click");
  await flushPromises();
  expect(mocks.terminals[0]).toMatchObject({ cols: 500, rows: 300 });
  expect(mocks.commands.terminalResize).toHaveBeenLastCalledWith({
    id: "pty-1",
    cols: 500,
    rows: 300,
  });
  expect(mocks.terminals[1]).toMatchObject({ cols: 80, rows: 24 });
  mocks.size = { cols: 90, rows: 30 };
  await wrapper.findAll('[role="tab"]')[1]!.trigger("click");
  await wrapper.findAll('[role="tab"]')[0]!.trigger("click");
  await flushPromises();
  expect(mocks.terminals.every((terminal) => terminal.cols === 90 && terminal.rows === 30)).toBe(
    true,
  );
  expect(mocks.commands.terminalResize).toHaveBeenLastCalledWith({
    id: "pty-1",
    cols: 90,
    rows: 30,
  });
});

it("does not send redundant PTY resizes while switching tabs or showing the same layout", async () => {
  const wrapper = mount(TerminalView, { props: { visible: true } });
  await flushPromises();
  await wrapper.get('[aria-label="terminal.new"]').trigger("click");
  await flushPromises();
  for (const tab of wrapper.findAll('[role="tab"]')) await tab.trigger("click");
  await wrapper.setProps({ visible: false });
  await wrapper.setProps({ visible: true });
  await flushPromises();
  expect(mocks.commands.terminalResize).not.toHaveBeenCalled();
});

it("waits for a measurable visible host without resizing from unavailable dimensions", async () => {
  const wrapper = mount(TerminalView, { props: { visible: true } });
  await flushPromises();
  mocks.commands.terminalResize.mockClear();
  mocks.size = undefined;
  await wrapper.find('[role="tab"]').trigger("click");
  await flushPromises();
  expect(mocks.terminals[0]).toMatchObject({ cols: 80, rows: 24 });
  expect(mocks.commands.terminalResize).not.toHaveBeenCalled();
});
