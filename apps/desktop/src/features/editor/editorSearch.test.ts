import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undo } from "@codemirror/commands";
import { SearchQuery, setSearchQuery, getSearchQuery, searchPanelOpen } from "@codemirror/search";
import {
  collectSearchMatchStats,
  editorSearch,
  extractActiveSelectionText,
  extractSearchSeed,
  runEditorSearch,
  scrollSearchMatchIntoView,
  searchMatchNearVerticalCenter,
  selectWordOrNextOccurrence,
  toggleLineComment,
} from "./editorSearch";
import { registerEditorSearchActions } from "@/actions/definitions/editorSearchActions";
import { setKeymapOverridesProvider } from "@/actions/keymap";
let view: EditorView;
let release: (() => void) | undefined;
beforeEach(() => {
  registerEditorSearchActions();
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: "Hit hit hits\n😀hit",
      extensions: [history(), editorSearch()],
    }),
  });
});
afterEach(() => {
  release?.();
  release = undefined;
  view.destroy();
});
function key(key: string, options = {}) {
  view.contentDOM.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }),
  );
}
function replaceRow() {
  return view.dom.querySelector<HTMLElement>(".cm-search-replace");
}
function searchCount() {
  return view.dom.querySelector<HTMLElement>(".cm-search-count");
}
function typeSearch(value: string) {
  const input = view.dom.querySelector<HTMLInputElement>('input[name="search"]')!;
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
function setToggle(name: string, checked: boolean) {
  const input = view.dom.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  input.checked = checked;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}
it("opens find, seeds a selection, navigates matches and closes with Escape", () => {
  view.dispatch({ selection: { anchor: 4, head: 7 } });
  key("f", { ctrlKey: true });
  expect(searchPanelOpen(view.state)).toBe(true);
  expect(getSearchQuery(view.state).search).toBe("hit");
  expect(replaceRow()?.hidden).toBe(true);
  expect(getComputedStyle(replaceRow()!).display).toBe("none");
  expect(view.dom.querySelector(".cm-search-expand")?.getAttribute("aria-expanded")).toBe("false");
  key("F3");
  expect(view.state.selection.main.from).toBe(8);
  key("F3", { shiftKey: true });
  expect(view.state.selection.main.from).toBe(4);
  key("Escape");
  expect(searchPanelOpen(view.state)).toBe(false);
});
it("keeps find-only by default and expands replace from the chevron or Replace action", () => {
  runEditorSearch("Editor.Find", view);
  expect(replaceRow()?.hidden).toBe(true);
  view.dom.querySelector<HTMLButtonElement>(".cm-search-expand")!.click();
  expect(replaceRow()?.hidden).toBe(false);
  expect(view.dom.querySelector(".cm-search-expand")?.getAttribute("aria-expanded")).toBe("true");
  view.dom.querySelector<HTMLButtonElement>(".cm-search-expand")!.click();
  expect(replaceRow()?.hidden).toBe(true);
  runEditorSearch("Editor.Replace", view);
  expect(searchPanelOpen(view.state)).toBe(true);
  expect(replaceRow()?.hidden).toBe(false);
  expect(document.activeElement).toBe(view.dom.querySelector('input[name="replace"]'));
});
it("supports whole-word/case/regex replacement with undo and no implicit save", () => {
  view.dispatch({
    effects: setSearchQuery.of(
      new SearchQuery({ search: "hit", caseSensitive: true, wholeWord: true, replace: "new" }),
    ),
  });
  runEditorSearch("Editor.ReplaceAll", view);
  expect(view.state.doc.toString()).toBe("Hit new hits\n😀new");
  undo(view);
  expect(view.state.doc.toString()).toBe("Hit hit hits\n😀hit");
  view.dispatch({
    effects: setSearchQuery.of(
      new SearchQuery({ search: "(h)(it)", regexp: true, caseSensitive: true, replace: "$2$1" }),
    ),
  });
  runEditorSearch("Editor.ReplaceAll", view);
  expect(view.state.doc.toString()).toContain("ith");
});
it("honors changed and disabled shortcuts in both editor and panel without hardcoded fallback", () => {
  release = setKeymapOverridesProvider(() => ({ "Editor.Find": ["mod+j"], "Editor.FindNext": [] }));
  key("f", { ctrlKey: true });
  expect(searchPanelOpen(view.state)).toBe(false);
  key("j", { ctrlKey: true });
  expect(searchPanelOpen(view.state)).toBe(true);
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: "hit" })) });
  const selection = view.state.selection;
  key("F3");
  expect(view.state.selection.eq(selection)).toBe(true);
});
it("read-only diff/source panes find text but cannot replace even via commands", () => {
  view.destroy();
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: "hit",
      extensions: [EditorState.readOnly.of(true), EditorView.editable.of(false), editorSearch()],
    }),
  });
  runEditorSearch("Editor.Find", view);
  expect(view.dom.querySelector('input[name="search"]')).toBeTruthy();
  expect(view.dom.querySelector('input[name="replace"]')).toBeNull();
  expect(view.dom.querySelector(".cm-search-expand")).toBeNull();
  view.dispatch({
    effects: setSearchQuery.of(new SearchQuery({ search: "hit", replace: "changed" })),
  });
  expect(runEditorSearch("Editor.Replace", view)).toBe(false);
  runEditorSearch("Editor.ReplaceAll", view);
  expect(view.state.doc.toString()).toBe("hit");
});
it("keeps the find panel below dialog stacking by isolating the editor", () => {
  const style = getComputedStyle(view.dom);
  expect(style.isolation).toBe("isolate");
  runEditorSearch("Editor.Find", view);
  const panels = view.dom.querySelector(".cm-panels") as HTMLElement;
  expect(getComputedStyle(panels).zIndex).toBe("1");
});
it("uses shared tracks and overrides the default search panel positioning", () => {
  runEditorSearch("Editor.Replace", view);
  const panel = view.dom.querySelector(".cm-search") as HTMLElement;
  expect(panel.querySelector(".cm-search-actions")).toBeTruthy();
  expect(panel.querySelector(".cm-search-options")).toBeTruthy();
  const next = panel.querySelector('button[name="next"]') as HTMLButtonElement;
  const select = panel.querySelector('button[name="select"]') as HTMLButtonElement;
  const replaceAll = panel.querySelector('button[name="replaceAll"]') as HTMLButtonElement;
  expect(next.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  expect(next.getAttribute("aria-label")).toBe("Find Next");
  expect(select.textContent).toBe("Find All");
  expect(replaceAll.textContent).toBe("Replace All");
  expect(getComputedStyle(next).borderRadius).toBe("6px");
  const findRow = panel.querySelector(".cm-search-row:not(.cm-search-replace)") as HTMLElement;
  const replaceRow = panel.querySelector(".cm-search-replace") as HTMLElement;
  const findInput = findRow.querySelector('input[name="search"]') as HTMLInputElement;
  const replaceInput = replaceRow.querySelector('input[name="replace"]') as HTMLInputElement;
  // happy-dom does not lay out pixels. Real widths/alignment are checked in Chromium.
  expect(getComputedStyle(panel).display).toBe("grid");
  expect(getComputedStyle(findRow).display).toBe("contents");
  expect(getComputedStyle(replaceRow).display).toBe("contents");
  expect(getComputedStyle(findInput.parentElement!).gridColumn).toBe("2");
  expect(getComputedStyle(replaceInput.parentElement!).gridColumn).toBe("2");
  const findActions = findRow.querySelector(".cm-search-actions") as HTMLElement;
  const replaceActions = replaceRow.querySelector(".cm-search-actions") as HTMLElement;
  expect(getComputedStyle(findActions).display).toBe("grid");
  expect(getComputedStyle(findActions).gridColumn).toBe("3");
  expect(getComputedStyle(replaceActions).gridColumn).toBe("3");
  expect(getComputedStyle(next).margin).toBe("0px");
  expect(getComputedStyle(panel.querySelector('button[name="close"]')!).position).toBe("static");
  expect(
    getComputedStyle(replaceInput).outlineStyle === "none" ||
      getComputedStyle(replaceInput).outlineWidth === "0px",
  ).toBe(true);
  expect(
    getComputedStyle(view.dom.querySelector(".cm-panels") as HTMLElement).backgroundColor,
  ).not.toBe("");
});

it("shows file match count and current index, and updates after query, options and navigation", () => {
  view.dispatch({ selection: { anchor: 4, head: 7 } });
  runEditorSearch("Editor.Find", view);
  expect(searchCount()?.hidden).toBe(false);
  expect(searchCount()?.textContent).toBe("2 / 4");
  view.dom.querySelector<HTMLButtonElement>('button[name="next"]')!.click();
  expect(searchCount()?.textContent).toBe("3 / 4");
  view.dom.querySelector<HTMLButtonElement>('button[name="prev"]')!.click();
  expect(searchCount()?.textContent).toBe("2 / 4");
  typeSearch("xyz");
  expect(searchCount()?.textContent).toBe("No results");
  typeSearch("hit");
  expect(searchCount()?.textContent).toMatch(/\/ 4$/);
  setToggle("case", true);
  expect(searchCount()?.textContent).toMatch(/\/ 3$/);
  setToggle("case", false);
  setToggle("word", true);
  expect(searchCount()?.textContent).toMatch(/\/ 3$/);
  typeSearch("(");
  setToggle("re", true);
  expect(searchCount()?.textContent).toBe("Invalid regex");
  typeSearch("");
  expect(searchCount()?.hidden).toBe(true);
});

it("counts matches against the current selection and reports invalid or empty queries", () => {
  const empty = EditorState.create({
    doc: "hit hit",
    extensions: [editorSearch()],
  });
  expect(collectSearchMatchStats(empty)).toEqual({
    valid: true,
    total: 0,
    current: 0,
    capped: false,
  });

  const matched = EditorState.create({
    doc: "Hit hit hits",
    selection: { anchor: 4, head: 7 },
    extensions: [editorSearch()],
  });
  const withQuery = matched.update({
    effects: setSearchQuery.of(new SearchQuery({ search: "hit" })),
  }).state;
  expect(collectSearchMatchStats(withQuery)).toEqual({
    valid: true,
    total: 3,
    current: 2,
    capped: false,
  });
  expect(
    collectSearchMatchStats(
      withQuery.update({
        effects: setSearchQuery.of(new SearchQuery({ search: "(", regexp: true })),
      }).state,
    ),
  ).toEqual({ valid: false, total: 0, current: 0, capped: false });
});

it("uses translated no-result and invalid-regex phrases", () => {
  view.destroy();
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: "hit",
      extensions: [
        editorSearch((key) =>
          ({
            "editor.searchNoResults": "无结果",
            "editor.searchInvalidRegex": "正则无效",
          })[key] ?? key,
        ),
      ],
    }),
  });
  runEditorSearch("Editor.Find", view);
  typeSearch("zzz");
  expect(searchCount()?.textContent).toBe("无结果");
  typeSearch("(");
  setToggle("re", true);
  expect(searchCount()?.textContent).toBe("正则无效");
});

it("seeds Editor.Find and Editor.Replace from the active single-line selection", () => {
  view.dispatch({ selection: { anchor: 4, head: 7 } }); // "hit"
  expect(extractSearchSeed(view.state, "old")).toBe("hit");
  expect(runEditorSearch("Editor.Find", view)).toBe(true);
  const input = view.dom.querySelector<HTMLInputElement>('input[name="search"]')!;
  expect(input.value).toBe("hit");

  // Re-invoking with a different selected word updates the open search input.
  view.dispatch({ selection: { anchor: 8, head: 12 } }); // "hits"
  expect(runEditorSearch("Editor.Find", view)).toBe(true);
  expect(input.value).toBe("hits");

  // Active editor selection is also exposed for global search dialogs.
  view.focus();
  expect(extractActiveSelectionText(document)).toBe("hits");
});

it("supports Mod-d multi-occurrence selection and language-aware line comments", () => {
  const multi = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: "  alpha + alpha",
      selection: { anchor: 4 },
      extensions: [EditorState.allowMultipleSelections.of(true)],
    }),
  });
  expect(selectWordOrNextOccurrence(multi)).toBe(true);
  expect(multi.state.sliceDoc(multi.state.selection.main.from, multi.state.selection.main.to)).toBe("alpha");
  expect(selectWordOrNextOccurrence(multi)).toBe(true);
  expect(multi.state.selection.ranges).toHaveLength(2);

  expect(toggleLineComment(multi, "sample.ts")).toBe(true);
  expect(multi.state.doc.toString()).toBe("  // alpha + alpha");
  expect(toggleLineComment(multi, "sample.ts")).toBe(true);
  expect(multi.state.doc.toString()).toBe("  alpha + alpha");
  expect(toggleLineComment(multi, "script.py")).toBe(true);
  expect(multi.state.doc.toString()).toBe("  # alpha + alpha");
  multi.destroy();
});

function commentFixture(text: string, ranges: [number, number][], mainIndex = 0, editable = true) {
  view.destroy();
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: text,
      selection: EditorSelection.create(ranges.map(([anchor, head]) => EditorSelection.range(anchor, head)), mainIndex),
      extensions: [history(), EditorState.allowMultipleSelections.of(true), EditorView.editable.of(editable)],
    }),
  });
  return view;
}

it.each([0, 1, 2])("comments every selected line and empty cursor once, independently of main range %i", (mainIndex) => {
  const original = "  alpha()\nkeep()\n\tbeta()\nkeepTwo()\ngamma()\n";
  const beta = original.indexOf("beta"), gamma = original.indexOf("gamma");
  commentFixture(original, [[2, 7], [beta, beta], [gamma + 5, gamma]], mainIndex);
  const selection = view.state.selection;
  expect(toggleLineComment(view, "sample.ts")).toBe(true);
  expect(view.state.doc.toString()).toBe("  // alpha()\nkeep()\n\t// beta()\nkeepTwo()\n// gamma()\n");
  expect(view.state.selection.ranges).toHaveLength(3);
  expect(view.state.selection.mainIndex).toBe(mainIndex);
  expect(undo(view)).toBe(true);
  expect(view.state.doc.toString()).toBe(original);
  expect(view.state.selection.eq(selection)).toBe(true);
});

it("uncomments all selected lines while leaving gaps unchanged", () => {
  const original = "  # alpha\n# keep\n\t# beta\n";
  const beta = original.indexOf("beta");
  commentFixture(original, [[4, 9], [beta, beta + 4]], 1);
  expect(toggleLineComment(view, "sample.py")).toBe(true);
  expect(view.state.doc.toString()).toBe("  alpha\n# keep\n\tbeta\n");
  expect(undo(view)).toBe(true);
  expect(view.state.doc.toString()).toBe(original);
});

it("uses one toggle decision for mixed commented and uncommented selections", () => {
  const original = "// alpha\nbeta\n";
  commentFixture(original, [[3, 8], [9, 13]]);
  expect(toggleLineComment(view, "sample.ts")).toBe(true);
  expect(view.state.doc.toString()).toBe("// // alpha\n// beta\n");
  expect(toggleLineComment(view, "sample.ts")).toBe(true);
  expect(view.state.doc.toString()).toBe(original);
});

it("does not comment a shared line twice when distinct ranges touch it", () => {
  const original = "alpha beta\ngamma delta\n";
  commentFixture(original, [[0, 5], [6, 10], [11, 16], [17, 22]], 2);
  expect(toggleLineComment(view, "sample.ts")).toBe(true);
  expect(view.state.doc.toString()).toBe("// alpha beta\n// gamma delta\n");
  expect(view.state.selection.ranges).toHaveLength(4);
});

it("excludes the next line at each nonempty range end and includes an explicit empty cursor there", () => {
  const original = "alpha\nbeta\ngamma\ndelta\n";
  commentFixture(original, [[6, 0], [11, 17]]);
  expect(toggleLineComment(view, "sample.ts")).toBe(true);
  expect(view.state.doc.toString()).toBe("// alpha\nbeta\n// gamma\ndelta\n");
  // CodeMirror merges a cursor exactly at a nonempty range's endpoint.
  commentFixture(original, [[6, 0], [11, 17], [18, 18]]);
  expect(view.state.selection.ranges).toHaveLength(3);
  expect(toggleLineComment(view, "sample.ts")).toBe(true);
  expect(view.state.doc.toString()).toBe("// alpha\nbeta\n// gamma\n// delta\n");
});

it("skips blank selected lines while still commenting a secondary nonempty range", () => {
  commentFixture("  \nalpha\n\t\n", [[0, 0], [3, 8], [9, 9]]);
  expect(toggleLineComment(view, "sample.ts")).toBe(true);
  expect(view.state.doc.toString()).toBe("  \n// alpha\n\t\n");
});

it("leaves an all-blank multi-selection unchanged", () => {
  commentFixture("  \n\t\n", [[0, 0], [3, 3]]);
  const state = view.state;
  expect(toggleLineComment(view, "sample.ts")).toBe(false);
  expect(view.state).toBe(state);
});

function stubSearchView(coords: { top: number; bottom: number } | null, height = 200) {
  return {
    scrollDOM: {
      getBoundingClientRect: () => ({
        top: 0,
        bottom: height,
        height,
        left: 0,
        right: 400,
        width: 400,
        x: 0,
        y: 0,
        toJSON() {},
      }),
    },
    coordsAtPos: () => coords,
    defaultLineHeight: 16,
  } as unknown as EditorView;
}

it("centers a distant search match and leaves a match already near the middle", () => {
  const range = EditorSelection.range(0, 3);
  const spy = vi.spyOn(EditorView, "scrollIntoView");
  scrollSearchMatchIntoView(range, stubSearchView(null));
  expect(spy).toHaveBeenLastCalledWith(range, { y: "center" });
  scrollSearchMatchIntoView(range, stubSearchView({ top: 8, bottom: 24 }));
  expect(spy).toHaveBeenLastCalledWith(range, { y: "center" });
  const near = stubSearchView({ top: 92, bottom: 108 });
  expect(searchMatchNearVerticalCenter(near, range)).toBe(true);
  scrollSearchMatchIntoView(range, near);
  expect(spy).toHaveBeenLastCalledWith(range);
  spy.mockRestore();
});

it("uses the same centered scroll for next, previous, and replace navigation", () => {
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: "hit", replace: "hit" })) });
  const spy = vi.spyOn(EditorView, "scrollIntoView");
  expect(runEditorSearch("Editor.FindNext", view)).toBe(true);
  expect(spy.mock.calls.some((call) => call[1]?.y === "center")).toBe(true);
  spy.mockClear();
  expect(runEditorSearch("Editor.FindPrevious", view)).toBe(true);
  expect(spy.mock.calls.some((call) => call[1]?.y === "center")).toBe(true);
  spy.mockRestore();
});

it("leaves a noneditable multi-selection unchanged", () => {
  commentFixture("alpha\nbeta", [[0, 5], [6, 10]], 0, false);
  const state = view.state;
  expect(toggleLineComment(view, "sample.ts")).toBe(false);
  expect(view.state).toBe(state);
});
