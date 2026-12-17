import type { CommitMessageSettings } from "@/lib/backend";

export const messageLengthRange = { min: 20, max: 500, step: 1 } as const;

function validLength(value: number | undefined) {
  return typeof value === "number" && Number.isInteger(value) &&
    value >= messageLengthRange.min && value <= messageLengthRange.max ? value : 72;
}

export function resolveCommitMessageSettings(settings?: Partial<CommitMessageSettings>) {
  return {
    blankLineAfterSubject: settings?.blankLineAfterSubject ?? true,
    limitSubject: settings?.limitSubject ?? true,
    subjectLimit: validLength(settings?.subjectLimit),
    limitBody: settings?.limitBody ?? false,
    bodyLimit: validLength(settings?.bodyLimit),
    showRightMargin: settings?.showRightMargin ?? true,
    wrapAtMargin: settings?.wrapAtMargin ?? false,
  };
}

function isProse(line: string) {
  // Do not reflow code, Markdown list/quote/comment lines, or Git trailers.
  return !!line.trim() && !/^(?:\s|[-*+]\s|\d+[.)]\s|[>#`~]|(?:BREAKING CHANGE|[\w-]+)(?::\s|\s#))/.test(line);
}

/** Replace the last usable word separator before the typing margin. */
export function typingBreak(line: string, margin: number, column: number) {
  if (line.length <= margin || !isProse(line)) return -1;
  // Leave unbroken words alone; wrapping before a space never moves words
  // already beyond the caret from one line to another.
  return line.lastIndexOf(" ", Math.min(margin, Math.max(0, column - 1)));
}

function fenceMarker(line: string) {
  return line.match(/^\s{0,3}(`{3,}|~{3,})/u)?.[1];
}

function nextFence(open: string | null, marker: string | undefined) {
  if (!marker) return open;
  if (!open) return marker;
  return marker[0] === open[0] && marker.length >= open.length ? null : open;
}

export function insideCodeFence(beforeLine: string) {
  const lines = beforeLine.split("\n");
  let open: string | null = null;
  for (let index = 1; index < lines.length; index++) {
    open = nextFence(open, fenceMarker(lines[index]!));
  }
  return open !== null;
}

/** Explicit body reformat preserves the subject and structured text. */
export function reflowCommitBody(message: string, margin: number) {
  const [subject = "", ...body] = message.split("\n");
  if (!body.length || !body.some((line) => line.length > margin)) return message;
  const output = [subject];
  let pending = "";
  let fence: string | null = null;
  for (const line of body) {
    const marker = fenceMarker(line);
    const inFence = !!fence;
    fence = nextFence(fence, marker);
    if (marker || inFence || !isProse(line)) {
      if (pending) output.push(pending);
      pending = "";
      output.push(line);
      continue;
    }
    for (const word of line.trim().split(/\s+/u)) {
      if (pending && pending.length + 1 + word.length > margin) {
        output.push(pending);
        pending = "";
      }
      pending = pending ? `${pending} ${word}` : word;
    }
  }
  if (pending) output.push(pending);
  return output.join("\n");
}
