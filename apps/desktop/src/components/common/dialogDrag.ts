import { type ObjectDirective } from "vue";

// Install once per stack entry. Wait for async component content before binding.
export function installDialogDrag(host: HTMLElement) {
  let x = 0;
  let y = 0;
  let drag:
    | { id: number; left: number; top: number; pointerX: number; pointerY: number }
    | undefined;
  let resizeObserver: ResizeObserver | undefined;
  let eventController: AbortController | undefined;
  let panel: HTMLElement | undefined;
  const mutationObserver = new MutationObserver(bind);

  function bind() {
    if (eventController) return;
    const nextPanel = host.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
    const title = nextPanel?.querySelector<HTMLElement>("[data-dialog-titlebar], header, h2");
    if (!nextPanel || !title) return;
    panel = nextPanel;
    title.dataset.dragHandle = "";
    eventController = new AbortController();
    const options = { signal: eventController.signal };

    function move(nextX: number, nextY: number) {
      if (!panel?.getClientRects().length) return;
      const rect = panel.getBoundingClientRect();
      const left = rect.left - x;
      const top = rect.top - y;
      x = Math.max(-left, Math.min(nextX, window.innerWidth - rect.width - left));
      y = Math.max(-top, Math.min(nextY, window.innerHeight - rect.height - top));
      panel.style.translate = `${x}px ${y}px`;
    }

    title.addEventListener(
      "pointerdown",
      (event) => {
        if (drag || event.button !== 0 || event.defaultPrevented || !event.isPrimary) return;
        if (
          (event.target as Element).closest(
            "input, textarea, button, a, select, [role=button], [contenteditable]",
          )
        )
          return;
        event.preventDefault();
        title.setPointerCapture(event.pointerId);
        drag = {
          id: event.pointerId,
          left: event.clientX - x,
          top: event.clientY - y,
          pointerX: event.clientX,
          pointerY: event.clientY,
        };
      },
      options,
    );
    title.addEventListener(
      "pointermove",
      (event) => {
        if (drag?.id !== event.pointerId) return;
        const dx = event.clientX - drag.pointerX;
        const dy = event.clientY - drag.pointerY;
        if (dx * dx + dy * dy >= 16) move(event.clientX - drag.left, event.clientY - drag.top);
      },
      options,
    );
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
      title.addEventListener(
        type,
        (event) => {
          if (event.pointerId === drag?.id) drag = undefined;
        },
        options,
      );
    }
    const clamp = () => {
      if (x || y) move(x, y);
    };
    resizeObserver = new ResizeObserver(clamp);
    resizeObserver.observe(panel);
    window.addEventListener("resize", clamp, options);
    mutationObserver.disconnect();
  }

  mutationObserver.observe(host, { childList: true, subtree: true });
  bind();
  return () => {
    mutationObserver.disconnect();
    resizeObserver?.disconnect();
    eventController?.abort();
  };
}

const cleanups = new WeakMap<HTMLElement, () => void>();
export const vDialogDrag: ObjectDirective<HTMLElement> = {
  mounted(host) {
    cleanups.set(host, installDialogDrag(host));
  },
  unmounted(host) {
    cleanups.get(host)?.();
    cleanups.delete(host);
  },
};
