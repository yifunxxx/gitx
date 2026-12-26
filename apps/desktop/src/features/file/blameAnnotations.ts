import { GutterMarker, type BlockInfo, type EditorView } from "@codemirror/view";
import type { BlameLine } from "@/lib/backend";
import { formatCommitTime } from "@/lib/commitTime";

function authorLane(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (Math.imul(hash, 31) + name.charCodeAt(i)) | 0;
  return (hash >>> 0) % 12;
}

class Annotation extends GutterMarker {
  constructor(
    readonly item: BlameLine,
    readonly local: string,
    readonly continuation: boolean,
    readonly tone: number,
  ) {
    super();
  }
  eq(other: Annotation) {
    return (
      this.item === other.item &&
      this.continuation === other.continuation &&
      this.tone === other.tone
    );
  }
  toDOM() {
    const row = document.createElement("button");
    const { line, sha, authorTime, author, summary, originalPath, notCommitted } = this.item;
    row.type = "button";
    row.tabIndex = -1;
    row.dataset.blameLine = String(line);
    row.setAttribute("aria-disabled", String(notCommitted));
    if (notCommitted) {
      row.textContent = row.title = this.local;
      return row;
    }
    row.dataset.blameCommit = sha;
    if (this.continuation) row.dataset.continuation = "";
    row.style.setProperty("--blame-age", this.tone + "%");
    row.style.setProperty("--blame-author", "var(--graph-lane-" + authorLane(author) + ")");
    const date = formatCommitTime(authorTime, "compact").slice(0, 10);
    for (const value of [sha.slice(0, 7), date, author]) {
      const label = document.createElement("span");
      label.textContent = value;
      row.appendChild(label);
    }
    row.title = [summary, author, formatCommitTime(authorTime), originalPath, sha]
      .filter(Boolean)
      .join("\n");
    return row;
  }
}

export function blameMarkers(lines: BlameLine[], local: string) {
  let oldest = Infinity,
    newest = -Infinity;
  // One byte per line avoids a backwards scan when an entire file belongs to one commit.
  const offsets = new Uint8Array(lines.length);
  for (const [index, line] of lines.entries()) {
    if (line.notCommitted) continue;
    if (lines[index - 1]?.sha === line.sha) offsets[index] = (offsets[index - 1]! + 1) % 10;
    oldest = Math.min(oldest, line.authorTime);
    newest = Math.max(newest, line.authorTime);
  }
  // Periodically repeat a long block's label so it remains identifiable after scrolling.
  return (view: EditorView, block: BlockInfo) => {
    const index = view.state.doc.lineAt(block.from).number - 1;
    const line = lines[index];
    if (!line) return null;
    const continuation = offsets[index] !== 0;
    const age =
      !line.notCommitted && newest > oldest ? (line.authorTime - oldest) / (newest - oldest) : 0;
    return new Annotation(line, local, continuation, 4 + Math.round(age * 14));
  };
}

export function annotationRow(event: Event) {
  return event.target instanceof Element
    ? event.target.closest<HTMLElement>("[data-blame-line]")
    : null;
}

// Only visit the rendered viewport. Keep no references to recycled CodeMirror rows.
export function highlightCommit(event: Event, sha?: string) {
  const gutter = event.currentTarget;
  if (!(gutter instanceof HTMLElement)) return;
  if (
    gutter.dataset.highlight === sha &&
    (!sha || annotationRow(event)?.hasAttribute("data-related"))
  )
    return;
  if (sha) gutter.dataset.highlight = sha;
  else delete gutter.dataset.highlight;
  for (const row of gutter.querySelectorAll<HTMLElement>("[data-blame-commit]")) {
    row.toggleAttribute("data-related", row.dataset.blameCommit === sha);
  }
}
