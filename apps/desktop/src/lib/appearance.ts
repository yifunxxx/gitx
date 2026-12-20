export type Theme = "system" | "light" | "dark";

export function isDarkTheme(theme: string, systemDark: boolean) {
  return theme === "dark" || (theme !== "light" && systemDark);
}

type RGB = readonly number[];

function mix(from: RGB, to: RGB, amount: number) {
  return from.map((n, i) => Math.round(n + (to[i]! - n) * amount));
}

function luminance(color: RGB) {
  const [r, g, b] = color.map(channel => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function readable(color: RGB, dark: boolean, ratio: number) {
  // Check against the dimmest light surface and the lightest dark surface.
  const background = luminance(dark ? [46, 47, 51] : [245, 245, 245]) + 0.05;
  const target = dark ? [255, 255, 255] : [0, 0, 0];
  for (let step = 0; step <= 20; step++) {
    const result = mix(color, target, step / 20);
    const value = luminance(result) + 0.05;
    if ((dark ? value / background : background / value) >= ratio) return result;
  }
  return target;
}

// Preserve the exact chosen fill. Derive legible text and tinted surfaces
// separately so white, black and very saturated swatches also work.
export function accentColors(hex: string | null | undefined, dark: boolean) {
  const value = hex?.trim();
  if (!value || !/^#[0-9a-f]{6}$/i.test(value)) return null;
  const fill = [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16));
  const blackText = luminance(fill) > 0.179;
  const tone = readable(fill, dark, 2);
  return {
    "--workbench-accent": fill.join(" "),
    "--primary-foreground": blackText ? "0 0 0" : "255 255 255",
    "--primary-hover": mix(fill, blackText ? [255, 255, 255] : [0, 0, 0], 0.1).join(" "),
    "--accent-ink": readable(fill, dark, 5).join(" "),
    "--accent-tone": tone.join(" "),
    "--accent": mix(dark ? [25, 25, 28] : [255, 255, 255], tone, dark ? 0.19 : 0.12).join(" "),
  };
}
