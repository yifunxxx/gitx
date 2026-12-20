import { expect, it } from "vitest";
import { accentColors } from "./appearance";

function luminance(rgb: string) {
  return rgb.split(" ").reduce((sum, value, i) => {
    const n = Number(value) / 255;
    return sum + [0.2126, 0.7152, 0.0722][i]! * (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
  }, 0);
}
function contrast(a: string, b: string) {
  const x = luminance(a) + 0.05;
  const y = luminance(b) + 0.05;
  return Math.max(x / y, y / x);
}

it.each(["#000000", "#ffffff", "#777777", "#3871e1", "#24a394", "#955ae0", "#e08855", "#00ff00", "#0000ff"])(
  "keeps %s intact and its buttons, hover state and links legible", hex => {
    for (const dark of [false, true]) {
      const colors = accentColors(hex, dark)!;
      const fill = colors["--workbench-accent"];
      expect(fill).toBe(hex.slice(1).match(/../g)!.map(value => parseInt(value, 16)).join(" "));
      expect(contrast(fill, colors["--primary-foreground"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colors["--primary-hover"], colors["--primary-foreground"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colors["--accent-ink"], dark ? "46 47 51" : "245 245 245")).toBeGreaterThanOrEqual(4.5);
    }
  },
);

it("restores the stylesheet defaults for missing or invalid colors", () => {
  for (const raw of [null, "", "red", "#ff00", "#12345678", "#ff0022;"]) {
    expect(accentColors(raw, true)).toBeNull();
  }
});
