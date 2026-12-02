/** Let an input or composing IME consume Escape before dismissing its dialog. */
export function handleDialogEscape(event: KeyboardEvent, dismiss: () => void) {
  if (
    event.key !== "Escape" ||
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.repeat
  )
    return;
  // Consume ordinary Escape even when dismiss keeps an in-flight write open.
  event.preventDefault();
  event.stopPropagation();
  dismiss();
}
