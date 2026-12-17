import { describe, expect, it } from "vitest";
import { reflowCommitBody, resolveCommitMessageSettings, typingBreak } from "./commitMessageFormatting";

it("restores the OpenIDEA defaults per field and accepts limits at both bounds", () => {
  expect(resolveCommitMessageSettings()).toEqual({
    blankLineAfterSubject: true, limitSubject: true, subjectLimit: 72, limitBody: false,
    bodyLimit: 72, showRightMargin: true, wrapAtMargin: false,
  });
  expect(resolveCommitMessageSettings({ subjectLimit: 20, bodyLimit: 500 })).toMatchObject({ subjectLimit: 20, bodyLimit: 500 });
  expect(resolveCommitMessageSettings({ subjectLimit: 0, bodyLimit: 70.5 })).toMatchObject({ subjectLimit: 72, bodyLimit: 72 });
});

describe("body formatting", () => {
  it("does not modify formatted code, quotes, blank lines or trailers", () => {
    const untouched = "    let index = 'long line with indentation';\n```typescript\nthis is unchanged text inside a long fenced example\n```\n> A quote that must stay on the same line\n\nBREAKING CHANGE: preserve this entire trailer";
    const message = `A long subject unchanged by body formatting\n\none two three four five six seven\n${untouched}`;
    expect(reflowCommitBody(message, 20)).toBe(message.replace("four five", "four\nfive"));
  });

  it.each(["- keep this long list item on one line", "Fixes: #12 and a note with spaces", "Awordwithnospacesatall"])("does not type-wrap %j", (line) => {
    expect(typingBreak(line, 20, line.length)).toBe(-1);
  });
});
