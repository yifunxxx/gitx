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
  terminal: "terminal",
} as const;
export type VcsToolId = keyof typeof vcsToolTabs;
export const gitTabs = ["log", "console", "worktrees"] as const;
export type GitTab = (typeof gitTabs)[number];
export type VcsToolTab = (typeof vcsToolTabs)[VcsToolId] | GitTab;
export function isGitTab(tab: unknown): tab is GitTab {
  return gitTabs.some((gitTab) => gitTab === tab);
}
export type ToolWindowId = "file" | "commit" | "notifications" | VcsToolId;
export function isVcsTool(id: ToolWindowId): id is VcsToolId {
  return id !== "file" && id !== "commit" && id !== "notifications";
}
export function tabForVcsTool(id: VcsToolId): VcsToolTab {
  return vcsToolTabs[id];
}
export function vcsToolForTab(tab: VcsToolTab | undefined): VcsToolId {
  if (tab === "update") return "updateInfo";
  if (!tab || isGitTab(tab)) return "git";
  return tab;
}
export const defaultToolDock: Record<ToolWindowId, DockSlot> = {
  file: "leftTop",
  commit: "leftTop",
  notifications: "rightTop",
  git: "bottomLeft",
  updateInfo: "bottomLeft",
  stashesShelves: "bottomLeft",
  stash: "bottomLeft",
  shelf: "bottomLeft",
  terminal: "bottomRight",
};
export function isDockSlot(value: unknown): value is DockSlot {
  return dockSlots.some((slot) => slot === value);
}
export function dockSide(slot: DockSlot) {
  return slot.startsWith("right") ? "right" : slot.startsWith("bottom") ? "bottom" : "left";
}
