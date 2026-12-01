import { afterEach, expect, it, vi } from "vitest";
import { EditorSelection, EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { getSearchQuery, SearchQuery, setSearchQuery } from "@codemirror/search";
import {
  editorSearch,
  extractActiveSelectionText,
  extractSearchSeed,
  runEditorSearch,
} from "./editorSearch";

const views: EditorView[] = [];
const elements: HTMLElement[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  document.getSelection()?.removeAllRanges();
  views.splice(0).forEach((view) => view.destroy());
  elements.splice(0).forEach((element) => element.remove());
});

function editor(doc: string | Text) {
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, extensions: [editorSearch()] }),
  });
  views.push(view);
  return view;
}

function largeDocument() {
  return Text.of(["first", ...Array(8192).fill("x".repeat(1023)), "last"]);
}

it.each(["", "previous query"])(
  "rejects a large automatic seed without reading its contents (%s)",
  (fallback) => {
    const doc = largeDocument();
    const state = EditorState.create({ doc, selection: { anchor: 0, head: doc.length } });
    const slice = vi.spyOn(state, "sliceDoc");
    expect(extractSearchSeed(state, fallback)).toBe(fallback || "last");
    expect(slice).not.toHaveBeenCalled();
  },
);

it.each(["Editor.Find", "Editor.Replace"] as const)(
  "opens %s on a large selection without materializing it",
  async (action) => {
    const view = editor(largeDocument());
    view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
    const original = EditorState.prototype.sliceDoc;
    let characters = 0;
    vi.spyOn(EditorState.prototype, "sliceDoc").mockImplementation(function (
      this: EditorState,
      from = 0,
      to = this.doc.length,
    ) {
      characters += to - from;
      return original.call(this, from, to);
    });
    expect(runEditorSearch(action, view)).toBe(true);
    await Promise.resolve();
    expect(view.dom.querySelector<HTMLInputElement>('input[name="search"]')?.value).toBe("last");
    expect(view.state.selection.main.to).toBe(view.state.doc.length);
    expect(characters).toBeLessThan(4096);
  },
);

it.each([199, 200, 201])("keeps the automatic seed boundary at %i UTF-16 units", (size) => {
  const selected = "😀".repeat(100).slice(0, size).padEnd(size, "x");
  const state = EditorState.create({ doc: selected, selection: { anchor: size, head: 0 } });
  expect(extractSearchSeed(state, "fallback")).toBe(size <= 200 ? selected : "fallback");
});

it.each(["alpha\nbeta", "alpha\rbeta", "  \t "])(
  "keeps rejecting multiline or blank seed %j",
  (doc) => {
    const state = EditorState.create({ doc, selection: { anchor: 0, head: doc.length } });
    expect(extractSearchSeed(state, "previous")).toBe("previous");
  },
);

it("does not limit an existing or manually entered long query", () => {
  const query = "q".repeat(400);
  const view = editor("small");
  view.dispatch({
    effects: setSearchQuery.of(
      new SearchQuery({ search: query, regexp: true, caseSensitive: true, replace: "next" }),
    ),
  });
  expect(extractSearchSeed(view.state, query)).toBe(query);
  runEditorSearch("Editor.Find", view);
  expect(getSearchQuery(view.state)).toMatchObject({
    search: query,
    regexp: true,
    caseSensitive: true,
    replace: "next",
  });
  const input = view.dom.querySelector<HTMLInputElement>('input[name="search"]')!;
  input.value = query + "extra";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  expect(getSearchQuery(view.state).search).toBe(query + "extra");
});

it("uses the full editor selection rather than a short rendered DOM fragment", () => {
  const view = editor(largeDocument());
  view.focus();
  view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
  const slice = vi.spyOn(view.state, "sliceDoc");
  const nativeString = vi
    .spyOn(document.getSelection()!, "toString")
    .mockReturnValue("visible fragment");
  expect(extractActiveSelectionText()).toBe("");
  expect(slice).not.toHaveBeenCalled();
  expect(nativeString).not.toHaveBeenCalled();
});

it("uses editor state when focus left the editor but its DOM selection remains", () => {
  const view = editor("alpha beta\n" + "x".repeat(10000));
  view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
  const node = view.contentDOM.querySelector(".cm-line")!.firstChild!;
  const range = document.createRange();
  range.setStart(node, 0);
  range.setEnd(node, 5);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  const slice = vi.spyOn(view.state, "sliceDoc");
  expect(extractActiveSelectionText()).toBe("");
  expect(slice).not.toHaveBeenCalled();
});

it.each(["input", "textarea"])("rejects a large %s selection before slicing its value", (tag) => {
  const input = document.createElement(tag) as HTMLInputElement | HTMLTextAreaElement;
  elements.push(input);
  document.body.append(input);
  input.value = "x".repeat(8 * 1024 * 1024);
  input.focus();
  input.select();
  const original = String.prototype.slice;
  let largeSlices = 0;
  vi.spyOn(String.prototype, "slice").mockImplementation(function (
    this: string,
    from?: number,
    to?: number,
  ) {
    if (this.length > 1024 && (to ?? this.length) - (from ?? 0) > 200) largeSlices++;
    return original.call(this, from, to);
  });
  expect(extractActiveSelectionText()).toBe("");
  expect(largeSlices).toBe(0);
});

it("keeps selected input text ahead of a previously active editor", () => {
  const view = editor("editor");
  view.focus();
  view.dispatch({ selection: { anchor: 0, head: 6 } });
  const input = document.createElement("textarea");
  elements.push(input);
  document.body.append(input);
  input.value = "before chosen after";
  input.focus();
  input.setSelectionRange(7, 13);
  expect(extractActiveSelectionText()).toBe("chosen");
  input.value = "x".repeat(201);
  input.select();
  expect(extractActiveSelectionText()).toBe("");
});

it("preserves native DOM selection text outside an editor", () => {
  const element = document.createElement("div");
  elements.push(element);
  document.body.append(element);
  element.innerHTML = "left <strong>chosen</strong> right";
  const node = element.querySelector("strong")!.firstChild!;
  const range = document.createRange();
  range.selectNodeContents(node);
  document.getSelection()!.addRange(range);
  expect(extractActiveSelectionText()).toBe("chosen");
});

it("uses only the main range when the editor has multiple selections", () => {
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: "one two three",
      extensions: [EditorState.allowMultipleSelections.of(true), editorSearch()],
      selection: EditorSelection.create(
        [EditorSelection.range(0, 3), EditorSelection.range(8, 13)],
        1,
      ),
    }),
  });
  views.push(view);
  view.focus();
  expect(extractActiveSelectionText()).toBe("three");
});

it.each(["text", "children", "after-child"])(
  "keeps DOM range %s boundaries and nested text",
  (kind) => {
    const element = document.createElement("div");
    elements.push(element);
    document.body.append(element);
    element.innerHTML =
      "<b>prefix</b><span>al<i>pha</i></span><strong>😀beta</strong><em>suffix</em>";
    const range = document.createRange();
    if (kind === "text") {
      range.setStart(element.children[1]!.firstChild!, 1);
      range.setEnd(element.children[2]!.firstChild!, 4);
    } else if (kind === "children") {
      range.setStart(element, 1);
      range.setEnd(element, 3);
    } else {
      range.setStart(element.children[0]!, 1);
      range.setEnd(element, 3);
    }
    const selection = document.getSelection()!;
    selection.addRange(range);
    const expected = selection.toString();
    expect(expected).toBe(kind === "text" ? "lpha😀be" : "alpha😀beta");
    expect(extractActiveSelectionText()).toBe(expected);
  },
);

it("does not inspect unselected DOM text before or after the range", () => {
  const element = document.createElement("div");
  elements.push(element);
  document.body.append(element);
  element.innerHTML =
    "<b>" + "x".repeat(10000) + "</b><span>chosen</span><i>" + "x".repeat(10000) + "</i>";
  const range = document.createRange();
  range.setStart(element, 1);
  range.setEnd(element, 2);
  document.getSelection()!.addRange(range);
  expect(extractActiveSelectionText()).toBe("chosen");
});

it("does not replace an invalid native selection with stale editor text", () => {
  const view = editor("editor");
  view.focus();
  view.dispatch({ selection: { anchor: 0, head: 6 } });
  const element = document.createElement("div");
  elements.push(element);
  document.body.append(element);
  element.tabIndex = 0;
  element.textContent = "x".repeat(201);
  element.focus();
  const range = document.createRange();
  range.selectNodeContents(element);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  expect(extractActiveSelectionText()).toBe("");
});

it("uses selected search-panel input ahead of the editor body selection", async () => {
  const view = editor("body");
  view.focus();
  view.dispatch({ selection: { anchor: 0, head: 4 } });
  runEditorSearch("Editor.Find", view);
  await Promise.resolve();
  const input = view.dom.querySelector<HTMLInputElement>('input[name="search"]')!;
  input.value = "selected query";
  input.focus();
  input.setSelectionRange(0, 8);
  expect(extractActiveSelectionText()).toBe("selected");
});

it("matches native DOM range text for mixed boundaries and nesting", () => {
  const element = document.createElement("div");
  elements.push(element);
  document.body.append(element);
  element.innerHTML =
    "lead <b>A<i>😀中</i>Z</b><!--ignored--><span></span><br><section>tail <em>" +
    "x".repeat(230) +
    "</em>end</section>";
  const points: [Node, number][] = [];
  function collect(node: Node) {
    const length =
      node.nodeType === 3 || node.nodeType === 8
        ? (node as CharacterData).length
        : node.childNodes.length;
    for (const offset of new Set([0, Math.floor(length / 2), length])) points.push([node, offset]);
    node.childNodes.forEach(collect);
  }
  collect(element);
  const selection = document.getSelection()!;
  for (const [from, start] of points)
    for (const [to, end] of points) {
      const range = document.createRange();
      range.setStart(from, start);
      range.setEnd(to, end);
      if (range.collapsed) continue;
      selection.removeAllRanges();
      selection.addRange(range);
      const expected = selection.toString();
      expect(
        extractActiveSelectionText(),
        `${from.nodeName}:${start} -> ${to.nodeName}:${end}`,
      ).toBe(expected.length <= 200 && expected.trim() && !/[\r\n]/.test(expected) ? expected : "");
    }
});
