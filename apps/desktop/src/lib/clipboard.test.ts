import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readClipboardText, writeClipboardText } from "./clipboard";

const mocks = vi.hoisted(() => ({
  desktop: true,
  readText: vi.fn(),
  writeText: vi.fn(),
  browserRead: vi.fn(),
  browserWrite: vi.fn(),
}));
vi.mock("./utils", () => ({ isTauri: () => mocks.desktop }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  readText: mocks.readText,
  writeText: mocks.writeText,
}));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.desktop = true;
  mocks.readText.mockResolvedValue("native text");
  mocks.writeText.mockResolvedValue(undefined);
  mocks.browserRead.mockResolvedValue("browser text");
  mocks.browserWrite.mockResolvedValue(undefined);
  vi.stubGlobal("navigator", {
    clipboard: { readText: mocks.browserRead, writeText: mocks.browserWrite },
  });
});
afterEach(() => vi.unstubAllGlobals());

it("reads native text without consulting browser clipboard permissions", async () => {
  await expect(readClipboardText()).resolves.toBe("native text");
  expect(mocks.readText).toHaveBeenCalledExactlyOnceWith();
  expect(mocks.browserRead).not.toHaveBeenCalled();
  expect(mocks.browserWrite).not.toHaveBeenCalled();
});

it.each(["", "中文 Ω\r\nsecond line\n"])("writes native text unchanged: %j", async (text) => {
  await expect(writeClipboardText(text)).resolves.toBeUndefined();
  expect(mocks.writeText).toHaveBeenCalledExactlyOnceWith(text);
  expect(mocks.browserRead).not.toHaveBeenCalled();
  expect(mocks.browserWrite).not.toHaveBeenCalled();
});

it("keeps an empty native read empty", async () => {
  mocks.readText.mockResolvedValue("");
  await expect(readClipboardText()).resolves.toBe("");
  expect(mocks.browserRead).not.toHaveBeenCalled();
});

it("supports desktop read and write when the browser clipboard API is unavailable", async () => {
  vi.stubGlobal("navigator", {});
  await expect(readClipboardText()).resolves.toBe("native text");
  await expect(writeClipboardText("native")).resolves.toBeUndefined();
});

it.each(["read", "write"])(
  "propagates native %s failures without falling back to a permission prompt",
  async (action) => {
    const failure = new Error("native clipboard unavailable");
    const method = action === "read" ? mocks.readText : mocks.writeText;
    method.mockRejectedValue(failure);
    await expect(action === "read" ? readClipboardText() : writeClipboardText("text")).rejects.toBe(
      failure,
    );
    expect(method).toHaveBeenCalledOnce();
    expect(mocks.browserRead).not.toHaveBeenCalled();
    expect(mocks.browserWrite).not.toHaveBeenCalled();
  },
);

it("uses the browser clipboard for the standalone web preview", async () => {
  mocks.desktop = false;
  await expect(readClipboardText()).resolves.toBe("browser text");
  await expect(writeClipboardText("网页\r\ntext")).resolves.toBeUndefined();
  expect(mocks.browserRead).toHaveBeenCalledExactlyOnceWith();
  expect(mocks.browserWrite).toHaveBeenCalledExactlyOnceWith("网页\r\ntext");
  expect(mocks.readText).not.toHaveBeenCalled();
  expect(mocks.writeText).not.toHaveBeenCalled();
});

it.each(["read", "write"])("propagates web %s failures without a native call", async (action) => {
  mocks.desktop = false;
  const failure = new Error("browser permission denied");
  (action === "read" ? mocks.browserRead : mocks.browserWrite).mockRejectedValue(failure);
  await expect(action === "read" ? readClipboardText() : writeClipboardText("text")).rejects.toBe(
    failure,
  );
  expect(mocks.readText).not.toHaveBeenCalled();
  expect(mocks.writeText).not.toHaveBeenCalled();
});

it("rejects unsupported web access instead of reporting success", async () => {
  mocks.desktop = false;
  vi.stubGlobal("navigator", {});
  await expect(readClipboardText()).rejects.toBeInstanceOf(TypeError);
  await expect(writeClipboardText("text")).rejects.toBeInstanceOf(TypeError);
  expect(mocks.readText).not.toHaveBeenCalled();
  expect(mocks.writeText).not.toHaveBeenCalled();
});
