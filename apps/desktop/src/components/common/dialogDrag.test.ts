import { expect, it, vi } from "vitest";
import { installDialogDrag } from "./dialogDrag";

function makePanel() {
  const host = document.createElement("div");
  host.innerHTML = '<div role="dialog"><header><span>Title</span><input/></header></div>';
  const panel = host.querySelector<HTMLElement>("[role=dialog]")!;
  const title = host.querySelector<HTMLElement>("header")!;
  title.setPointerCapture = vi.fn();
  panel.getClientRects = () => [new DOMRect()] as unknown as DOMRectList;
  panel.getBoundingClientRect = () => new DOMRect(100, 100, 200, 150);
  return { host, panel, title };
}

it("drags only by the title, bounds offsets, resets and detaches listeners", () => {
  const { host, panel, title } = makePanel();
  const release = installDialogDrag(host);
  const send = (type: string, x: number, target: Element = title) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: 1,
        isPrimary: true,
        clientX: x,
        clientY: 50,
      }),
    );
  send("pointerdown", 50, host.querySelector("input")!);
  expect(title.setPointerCapture).not.toHaveBeenCalled();
  send("pointerdown", 50);
  send("pointermove", 52);
  expect(panel.style.translate).toBe("");
  send("pointermove", -200);
  expect(panel.style.translate).toBe("-100px 0px");
  send("pointercancel", 0);
  send("pointermove", 70);
  expect(panel.style.translate).toBe("-100px 0px");
  release();
  send("pointerdown", 80);
  expect(title.setPointerCapture).toHaveBeenCalledTimes(1);
});

it("binds when dialog content mounts after its host", async () => {
  const host = document.createElement("div");
  const release = installDialogDrag(host);
  const { panel, title } = makePanel();
  host.append(panel);
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  title.dispatchEvent(
    new PointerEvent("pointerdown", {
      bubbles: true,
      pointerId: 2,
      isPrimary: true,
      clientX: 20,
      clientY: 20,
    }),
  );
  title.dispatchEvent(
    new PointerEvent("pointermove", {
      bubbles: true,
      pointerId: 2,
      isPrimary: true,
      clientX: 60,
      clientY: 20,
    }),
  );
  expect(panel.style.translate).toBe("40px 0px");
  release();
});
