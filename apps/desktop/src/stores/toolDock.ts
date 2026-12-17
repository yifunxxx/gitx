export const dockSlots = [
  "leftTop",
  "leftBottom",
  "bottomLeft",
  "bottomRight",
  "rightBottom",
  "rightTop",
] as const;
export type DockSlot = (typeof dockSlots)[number];
const vcsToolTabs = {
  git: "log",
  updateInfo: "update",
  stashesShelves: "stashesShelves",
  stash: "stash",
  shelf: "shelf",
  worktrees: "worktrees",
  console: "console",
  terminal: "terminal",
} as const;
export type VcsToolId = keyof typeof vcsToolTabs;
export type VcsToolTab = (typeof vcsToolTabs)[VcsToolId];
export type ToolWindowId = "file" | "commit" | VcsToolId;
export function isVcsTool(id: ToolWindowId): id is VcsToolId {
  return id !== "file" && id !== "commit";
}
export function tabForVcsTool(id: VcsToolId): VcsToolTab {
  return vcsToolTabs[id];
}
export function vcsToolForTab(tab: VcsToolTab | undefined): VcsToolId {
  if (tab === "update") return "updateInfo";
  if (!tab || tab === "log") return "git";
  return tab;
}
export const defaultToolDock: Record<ToolWindowId, DockSlot> = {
  file: "leftTop",
  commit: "leftTop",
  git: "bottomLeft",
  updateInfo: "bottomLeft",
  stashesShelves: "bottomLeft",
  stash: "bottomLeft",
  shelf: "bottomLeft",
  worktrees: "bottomLeft",
  console: "bottomRight",
  terminal: "bottomRight",
};
export function isDockSlot(value: unknown): value is DockSlot {
  return dockSlots.some((slot) => slot === value);
}
export function dockSide(slot: DockSlot) {
  return slot.startsWith("right") ? "right" : slot.startsWith("bottom") ? "bottom" : "left";
}
