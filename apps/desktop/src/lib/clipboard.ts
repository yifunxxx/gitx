import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { isTauri } from "./utils";

// Desktop actions use the operating system clipboard without a WebView
// permission prompt. Keep browser access only for the standalone web preview;
// falling back after a native failure would bring that prompt back.
export async function readClipboardText(): Promise<string> {
  return isTauri() ? readText() : navigator.clipboard.readText();
}

export async function writeClipboardText(text: string): Promise<void> {
  if (isTauri()) await writeText(text);
  else await navigator.clipboard.writeText(text);
}
