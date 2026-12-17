export const dockSlots = [
  "leftTop",
  "leftBottom",
  "bottomLeft",
  "bottomRight",
  "rightBottom",
  "rightTop",
] as const;
export type DockSlot = (typeof dockSlots)[number];
export type ToolWindowId = "file" | "commit" | "git";
export const defaultToolDock: Record<ToolWindowId, DockSlot> = {
  file: "leftTop",
  commit: "leftTop",
  git: "bottomLeft",
};
export function isDockSlot(value: unknown): value is DockSlot {
  return dockSlots.some((slot) => slot === value);
}
export function dockSide(slot: DockSlot) {
  return slot.startsWith("right") ? "right" : slot.startsWith("bottom") ? "bottom" : "left";
}
