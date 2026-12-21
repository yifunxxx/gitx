/** GitHub Desktop title-bar heights: Tahoe 32, Big Sur 26, older 22. */
export function macTitleBarHeight(osVersion: string): number {
  const major = Number.parseInt(osVersion.split(".")[0] ?? "", 10);
  if (!Number.isFinite(major) || major <= 0) return 32;
  if (major >= 26) return 32;
  if (major >= 11) return 26;
  return 22;
}
