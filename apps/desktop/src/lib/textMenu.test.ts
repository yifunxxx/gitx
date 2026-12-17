import { afterEach, expect, it, vi } from "vitest";
import { readClipboardText, writeClipboardText } from "./clipboard";
import { textMenuFor } from "./textMenu";

vi.mock("./clipboard", () => ({
  readClipboardText: vi.fn(),
  writeClipboardText: vi.fn(),
}));
afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
  Reflect.deleteProperty(document, "execCommand");
});
function input(type = "text") {
  const el = document.createElement("input");
  el.type = type;
  el.value = "Git changes";
  document.body.append(el);
  el.focus();
  el.setSelectionRange(4, 11);
  return el;
}
it("copies the original selection and allows select-all but never mutates readonly fields", async () => {
  const el = input();
  el.readOnly = true;
  const menu = textMenuFor(el)!;
  expect(menu.commands.filter((c) => !c.disabled).map((c) => c.id)).toEqual([
    "copy",
    "selectAll",
  ]);
  await menu.run("selectAll");
  expect(el.selectionStart).toBe(0);
  await menu.run("copy");
  expect(writeClipboardText).toHaveBeenCalledWith("changes");
});
it("never offers password copy or cut", async () => {
  const menu = textMenuFor(input("password"))!;
  expect(menu.commands.filter((c) => !c.disabled).map((c) => c.id)).toEqual([
    "paste",
    "selectAll",
  ]);
  await menu.run("copy");
  expect(writeClipboardText).not.toHaveBeenCalled();
});
it("does not read the clipboard on open or paste into a different field after a delayed read", async () => {
  const el = input();
  const menu = textMenuFor(el)!;
  expect(readClipboardText).not.toHaveBeenCalled();
  const exec = vi.fn().mockReturnValue(true);
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: exec,
  });
  vi.mocked(readClipboardText).mockResolvedValue("x");
  const pending = menu.run("paste");
  input();
  await pending;
  expect(exec).not.toHaveBeenCalled();
  await menu.run("paste");
  expect(exec).toHaveBeenCalledWith("insertText", false, "x");
});
it("only offers Copy on a document selection under the pointer", async () => {
  const text = document.createElement("p");
  text.textContent = "selection";
  document.body.append(text);
  document.getSelection()!.selectAllChildren(text);
  const menu = textMenuFor(text)!;
  expect(menu.commands.map((c) => c.id)).toEqual(["copy"]);
  await menu.run("copy");
  expect(writeClipboardText).toHaveBeenCalledWith("selection");
});
