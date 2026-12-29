import { nextTick } from "vue";
import { useLayoutStore } from "@/stores/layoutStore";

/** Return true when opening/focusing the message consumes this invocation. */
export async function focusCommitUi(): Promise<boolean> {
  const previous = document.activeElement;
  const layout = useLayoutStore();
  layout.showLeftTab("commit");
  layout.commitControlsHidden = false;
  layout.commitContent = "changes";
  await nextTick();
  const el = document.querySelector<HTMLElement>("[data-gitx-commit-message]");
  // Only an uninterrupted focus on the same field can confirm a write.
  if (el && previous === el) return document.activeElement !== el;
  el?.focus({ preventScroll: true });
  return true;
}
