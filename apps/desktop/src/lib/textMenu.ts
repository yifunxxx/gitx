import { readClipboardText, writeClipboardText } from "@/lib/clipboard";
import { Clipboard, Copy, Scissors, TextSelect } from "@lucide/vue";

export const textCommands = [
  { id: "cut", icon: Scissors, key: "X" },
  { id: "copy", icon: Copy, key: "C" },
  { id: "paste", icon: Clipboard, key: "V" },
  { id: "selectAll", icon: TextSelect, key: "A" },
] as const;
type Command = (typeof textCommands)[number]["id"];

// Capture only this field's selection. A document-wide selection may belong to
// an unrelated pane; never offer to copy it from a password or readonly field.
export function textMenuFor(target: Element) {
  const element = target.closest<HTMLElement>(
    "input,textarea,[contenteditable]",
  );
  const field =
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement
      ? element
      : null;
  if (
    field instanceof HTMLInputElement &&
    !["text", "search", "tel", "email", "url", "number", "password"].includes(
      field.type,
    )
  )
    return null;
  if (
    element &&
    !field &&
    !["", "true", "plaintext-only"].includes(
      element.getAttribute("contenteditable")?.toLowerCase() ?? "false",
    )
  )
    return null;
  const secret = field?.type === "password";
  const selection = document.getSelection();
  const range =
    !field &&
    selection?.rangeCount &&
    selection.getRangeAt(0).intersectsNode(element ?? target)
      ? selection.getRangeAt(0).cloneRange()
      : null;
  const start = field?.selectionStart;
  const end = field?.selectionEnd;
  const text = field
    ? !secret && start != null && end != null
      ? field.value.slice(start, end)
      : ""
    : (range?.toString() ?? "");
  if (!element && !text) return null;
  const writable = () =>
    !!element &&
    (field ? !field.readOnly && !field.disabled : element.isContentEditable);
  const commands = textCommands
    .filter(({ id }) => element || id === "copy")
    .map((command) => ({
      ...command,
      disabled: {
        cut: !text || !writable(),
        copy: !text,
        paste: !writable(),
        selectAll: !(field ? field.value : element?.textContent),
      }[command.id],
    }));
  element?.focus({ preventScroll: true });
  async function run(id: Command) {
    if (
      !target.isConnected ||
      !commands.some((c) => c.id === id && !c.disabled)
    )
      return;
    if (id === "copy") return writeClipboardText(text);
    if (!element?.isConnected || element.closest("[inert], [hidden]")) return;
    element.focus({ preventScroll: true });
    if (document.activeElement !== element) return;
    if (id === "selectAll") {
      if (field) field.select();
      else document.execCommand("selectAll");
      return;
    }
    if (!writable()) return;
    if (field && start != null && end != null) {
      if (!secret && field.value.slice(start, end) !== text) return;
      field.setSelectionRange(start, end);
    } else if (range && element.contains(range.commonAncestorContainer)) {
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    // Browser editing commands preserve undo history and dispatch native input.
    if (id === "cut") {
      if (field?.type !== "password" && !document.execCommand("cut"))
        throw new Error("Cut failed");
      return;
    }
    const before = field ? field.value : element.textContent;
    const value = await readClipboardText();
    if (
      !value ||
      !element.isConnected ||
      !writable() ||
      document.activeElement !== element ||
      (field
        ? field.value !== before ||
          field.selectionStart !== start ||
          field.selectionEnd !== end
        : element.textContent !== before)
    )
      return;
    if (
      !document.execCommand("insertText", false, value.replace(/\r\n?/g, "\n"))
    )
      throw new Error("Paste failed");
  }
  return { commands, run };
}
