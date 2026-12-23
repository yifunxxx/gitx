import { expect, it } from "vitest";
import type { DiffHunk } from "@/lib/backend";
import type { EditorView } from "@codemirror/view";
import { Text } from "@codemirror/state";
import { buildCollapsedSides } from "./collapsedDiff";
import { changeBands, visibleBands } from "./diffBands";

function hunk(lines: string[], oldStart = 1, newStart = 1): DiffHunk {
  return {
    lines,
    oldStart,
    newStart,
    index: 0,
    header: "",
    oldLines: lines.filter((l) => /^[- ]/.test(l)).length,
    newLines: lines.filter((l) => /^[+ ]/.test(l)).length,
  };
}

it("splits changes at context and spans the actual lines on each side", () => {
  const h = hunk([" a", "-b", "+c", "+d", " e", "-f", " g", "+h"], 12, 22);
  expect(changeBands([h], false)).toEqual([
    { left: 12, right: 22, removed: 1, added: 2 },
    { left: 14, right: 25, removed: 1, added: 0 },
    { left: 16, right: 26, removed: 0, added: 1 },
  ]);
});

it("aligns collapsed gaps, blank placeholders and missing-final-newline annotations", () => {
  const hs = [
    hunk([" a", "-b", "-c", "+d", " e", "+f"], 12, 22),
    hunk(
      ["-last", "\\ No newline at end of file", "+other", "\\ No newline at end of file"],
      80,
      90,
    ),
  ];
  const sides = buildCollapsedSides(hs);
  expect(sides.left.text).toBe("a\nb\nc\ne\n\n⋯\nlast");
  expect(sides.right.text).toBe("a\nd\n\ne\nf\n⋯\nother");
  expect(changeBands(hs, true)).toEqual([
    { left: 1, right: 1, removed: 2, added: 1 },
    { left: 4, right: 4, removed: 0, added: 1 },
    { left: 6, right: 6, removed: 1, added: 1 },
  ]);
});

it("uses the preceding line for zero-count sides including an empty document", () => {
  expect(changeBands([hunk(["+new"], 0, 1), hunk(["-remove"], 8, 8)], false)).toEqual([
    { left: 0, right: 0, removed: 0, added: 1 },
    { left: 7, right: 8, removed: 1, added: 0 },
  ]);
});

function pane(documentTop: number) {
  const doc = Text.of(new Array(10).fill("row"));
  return {
    documentTop,
    state: { doc },
    scrollDOM: { clientHeight: 60 },
    lineBlockAt(pos: number) {
      const bottom = doc.lineAt(pos).number * 20;
      return { top: bottom - 20, bottom };
    },
  } as unknown as EditorView;
}

it("clips offscreen changes and follows independently clamped scrolling through the gutter", () => {
  const bands = changeBands(
    [hunk(["-a", " b", " c", "+d", " e", "-f", "+g", " h", " i", " j", "-k"])],
    false,
  );
  const paths = visibleBands(bands, pane(-20), pane(0), 20, 32, 50);
  expect(paths.map((p) => p.kind)).toEqual(["insert", "modify"]);
  expect(paths[0]!.path).toBe("M0 20 C16 20 16 20 32 20 V40 C16 40 16 20 0 20 Z");
  expect(paths[0]!.continuation).toBe("M32 20 h50 V40 h-50 Z");
  expect(visibleBands(bands, pane(20), pane(20), 20, 32, 10)[0]!.kind).toBe("delete");
});

it("anchors a replacement at the bottom of the final line", () => {
  const bands = changeBands([hunk(["-a", "+b"], 10, 10)], false);
  expect(visibleBands(bands, pane(-160), pane(-160), 0, 32, 30)[0]!.path).toContain("32 20 V40");
});
