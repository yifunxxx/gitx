import { afterEach, beforeEach, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undo } from "@codemirror/commands";
import { SearchQuery, setSearchQuery, getSearchQuery, searchPanelOpen } from "@codemirror/search";
import {
  editorSearch,
  extractActiveSelectionText,
  extractSearchSeed,
  runEditorSearch,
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
