export type Theme = "system" | "light" | "dark";

export function isDarkTheme(theme: string, systemDark: boolean) {
  return theme === "dark" || (theme !== "light" && systemDark);
}
