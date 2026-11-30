import { describe, expect, it } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  extractActiveSelectionText,
  extractSearchSeed,
  findAllMatches,
  pickInitialMatchIndex,
  selectWordOrNextOccurrence,
  toggleLineComment,
} from "./editorSearch";

describe("editorSearch", () => {
  it("prioritizes single-line selection over fallback and falls back to caret word", () => {
    const doc = "const alpha = beta + alpha;\nsecond line";
    const selectedState = EditorState.create({
      doc,
      selection: EditorSelection.range(14, 18), // "beta"
    });
    expect(extractSearchSeed(selectedState, "oldQuery")).toBe("beta");

    const caretOnlyWithFallback = EditorState.create({
      doc,
      selection: EditorSelection.cursor(8), // inside "alpha"
    });
    expect(extractSearchSeed(caretOnlyWithFallback, "oldQuery")).toBe("oldQuery");
    expect(extractSearchSeed(caretOnlyWithFallback, "")).toBe("alpha");

    const multiLineState = EditorState.create({
      doc,
      selection: EditorSelection.range(6, 34),
    });
    expect(extractSearchSeed(multiLineState, "keep")).toBe("keep");
  });

  it("extracts active selection from a focused CodeMirror editor or DOM input", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: "hello targetWord world",
        selection: EditorSelection.range(6, 16),
      }),
    });
    view.focus();
    expect(extractActiveSelectionText(document)).toBe("targetWord");
    view.destroy();
    host.remove();

    const input = document.createElement("input");
    input.value = "commit message";
    document.body.appendChild(input);
    input.focus();
    input.setSelectionRange(7, 14);
    expect(extractActiveSelectionText(document)).toBe("message");
    input.remove();
  });

  it("supports case-sensitive, whole-word, and regex search safely", () => {
    const text = "foo Foo foobar foo";
    expect(
      findAllMatches(text, "foo", { caseSensitive: false, wholeWord: false, regex: false }).matches,
    ).toHaveLength(4);
    expect(
      findAllMatches(text, "foo", { caseSensitive: true, wholeWord: false, regex: false }).matches,
    ).toHaveLength(3);
    expect(
      findAllMatches(text, "foo", { caseSensitive: true, wholeWord: true, regex: false }).matches,
    ).toHaveLength(2);
    expect(
      findAllMatches(text, "f[o]+", { caseSensitive: true, wholeWord: true, regex: true }).matches,
    ).toHaveLength(2);

    const invalid = findAllMatches(text, "[unclosed", {
      caseSensitive: false,
      wholeWord: false,
      regex: true,
    });
    expect(invalid.matches).toEqual([]);
    expect(invalid.error).toBeTruthy();

    // Zero-length regex must not hang
    const zeroLen = findAllMatches("abc", "^|$", {
      caseSensitive: false,
      wholeWord: false,
      regex: true,
    });
    expect(zeroLen.error).toBeNull();

    expect(
      pickInitialMatchIndex(
        [
          { from: 0, to: 3 },
          { from: 10, to: 13 },
        ],
        5,
      ),
    ).toBe(1);
  });

  it("selects word under caret and adds next occurrence on repeated Mod-d", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: "item + item + item",
        selection: EditorSelection.cursor(2),
        extensions: [EditorState.allowMultipleSelections.of(true)],
      }),
    });

    expect(selectWordOrNextOccurrence(view)).toBe(true);
    expect(view.state.selection.ranges).toHaveLength(1);
    expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe("item");

    expect(selectWordOrNextOccurrence(view)).toBe(true);
    expect(view.state.selection.ranges).toHaveLength(2);
    expect(view.state.selection.ranges[1]).toMatchObject({ from: 7, to: 11 });

    view.destroy();
    host.remove();
  });

  it("toggles language-aware line comments", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: "  const a = 1;\n  const b = 2;",
        selection: EditorSelection.range(0, 29),
      }),
    });

    expect(toggleLineComment(view, "sample.ts")).toBe(true);
    expect(view.state.doc.toString()).toBe("  // const a = 1;\n  // const b = 2;");

    expect(toggleLineComment(view, "sample.ts")).toBe(true);
    expect(view.state.doc.toString()).toBe("  const a = 1;\n  const b = 2;");

    expect(toggleLineComment(view, "script.py")).toBe(true);
    expect(view.state.doc.toString()).toBe("  # const a = 1;\n  # const b = 2;");

    view.destroy();
    host.remove();
  });
});
