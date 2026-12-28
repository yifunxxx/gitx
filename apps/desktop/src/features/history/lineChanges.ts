import type { DiffHunk } from "@/lib/backend";

// git log -L follows the entire previous range of a replacement. In older
// revisions that range can span a whole file with only a few changed rows.
export function lineChanges(hunks: DiffHunk[]): DiffHunk[] {
  const changes: DiffHunk[] = [];
  for (const hunk of hunks) {
    let old = hunk.oldStart + Number(!hunk.oldLines);
    let next = hunk.newStart + Number(!hunk.newLines);
    let block: DiffHunk | undefined;
    function finish() {
      if (!block) return;
      if (!block.oldLines) block.oldStart--;
      if (!block.newLines) block.newStart--;
      block.header = `@@ -${block.oldStart},${block.oldLines} +${block.newStart},${block.newLines} @@`;
      changes.push(block);
      block = undefined;
    }
    for (const row of hunk.lines) {
      if (row.startsWith(" ")) {
        finish();
        old++;
        next++;
      } else if (row.startsWith("\\")) {
        block?.lines.push(row);
      } else if (row.startsWith("-") || row.startsWith("+")) {
        block ??= {
          index: changes.length,
          header: "",
          oldStart: old,
          newStart: next,
          oldLines: 0,
          newLines: 0,
          lines: [],
        };
        block.lines.push(row);
        if (row.startsWith("-")) {
          old++;
          block.oldLines++;
        } else {
          next++;
          block.newLines++;
        }
      }
    }
    finish();
  }
  return changes;
}
