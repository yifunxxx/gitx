import { afterEach, expect, it, vi } from "vitest";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undoDepth } from "@codemirror/commands";
import {
  LanguageDescription,
  foldable,
  foldedRanges,
  forceParsing,
  language,
  syntaxTree,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import {
  awaitEditorFoldingParsed,
  awaitEditorLanguage,
  countFoldableLines,
  editorFolding,
  editorFoldingState,
  foldAllFileCode,
  foldFileCode,
  unfoldAllFileCode,
  unfoldFileCode,
} from "./editorFolding";

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  vi.restoreAllMocks();
});

function editor(
  doc: string,
  path = "sample.json",
  extra: Parameters<typeof EditorState.create>[0] = {},
) {
  let filename = path;
  const viewConfig = new Compartment();
  const extensions = editorFolding({ path: () => filename });
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      ...extra,
      doc,
      extensions: [
        history(),
        editorFoldingState,
        viewConfig.of(extensions),
        extra.extensions ?? [],
      ],
    }),
  });
  views.push(view);
  return {
    view,
    viewConfig,
    extensions,
    rename(path: string) {
      filename = path;
      view.dispatch({});
    },
  };
}
function ranges(view: EditorView) {
  const result: { from: number; to: number }[] = [];
  foldedRanges(view.state).between(0, view.state.doc.length, (from, to) => {
    result.push({ from, to });
  });
  return result.sort((left, right) => left.from - right.from);
}
async function settled(view: EditorView) {
  await vi.waitFor(() => expect(view.dom.getAttribute("aria-busy")).toBe("false"));
}
async function loaded(view: EditorView) {
  expect(await awaitEditorLanguage(view)).toBe(true);
  if (view.state.facet(language))
    expect(forceParsing(view, view.state.doc.length, 1000)).toBe(true);
}

it("folds JSON nested objects and arrays without treating string braces as blocks", async () => {
  const text =
    '{\n  "literal": "{ [ } ]",\n  "nested": {\n    "items": [\n      1, 2\n    ]\n  }\n}';
  const { view } = editor(text);
  await loaded(view);
  expect(view.dom.querySelector(".cm-foldGutter")).toBeTruthy();
  const line = view.state.doc.line(2);
  expect(foldable(view.state, line.from, line.to)).toBeNull();
  expect(foldAllFileCode(view)).toBe(true);
  await settled(view);
  expect(ranges(view)).toHaveLength(3);
  expect(view.state.doc.toString()).toBe(text);
  expect(undoDepth(view.state)).toBe(0);
  expect(unfoldFileCode(view)).toBe(true);
  expect(ranges(view)).toHaveLength(2);
  expect(unfoldAllFileCode(view)).toBe(true);
  expect(ranges(view)).toEqual([]);
});

it("uses standard JavaScript syntax so comments and template strings do not manufacture brackets", async () => {
  const { view } = editor(
    "function test() {\n  // {\n  const text = `literal }`;\n  return {\n    value: 1\n  };\n}",
    "sample.js",
  );
  await loaded(view);
  const comment = view.state.doc.line(2);
  expect(foldable(view.state, comment.from, comment.to)).toBeNull();
  foldAllFileCode(view);
  await settled(view);
  expect(ranges(view)).toHaveLength(2);
});

it("detects JSON objects in a text file from its prefix", async () => {
  const { view } = editor('\ufeff  {\n "x": [\n  1\n ]\n}', "payload.txt");
  await loaded(view);
  expect(view.state.facet(language)?.name).toBe("json");
  foldAllFileCode(view);
  await settled(view);
  expect(ranges(view)).toHaveLength(2);
});

it("folds unknown indentation blocks with tabs, blank lines and independent siblings", async () => {
  const { view } = editor(
    "root\n\tchild\n\t\tgrandchild\n\n\tother\nnext\n  item",
    "notes.unknown",
  );
  await loaded(view);
  foldAllFileCode(view);
  await settled(view);
  expect(ranges(view)).toEqual([
    { from: 4, to: 32 },
    { from: 11, to: 24 },
    { from: 37, to: 44 },
  ]);
  expect(view.state.doc.toString()).toContain("\t\tgrandchild");
});

it("does not hide a truncated unknown indentation block beyond the bounded scan", async () => {
  const { view } = editor("root\n" + "  row\n".repeat(20_002) + "next", "notes.unknown");
  await loaded(view);
  expect(foldable(view.state, 0, 4)).toBeNull();
});

function unknownState(doc: string) {
  return EditorState.create({
    doc,
    extensions: [editorFoldingState, editorFolding({ path: () => "notes.unknown" })],
  });
}

it.each(["blank", "indent", "word"])("does not scan an over-budget %s first line for indentation", (shape) => {
  const first = shape === "word" ? "x".repeat(500_001) : " ".repeat(500_001) + (shape === "indent" ? "root" : "");
  const state = unknownState(first + "\n  child\nend");
  const trim = vi.spyOn(String.prototype, "trim");
  expect(foldable(state, 0, first.length)).toBeNull();
  expect(trim.mock.contexts.some((text) => String(text).length > 500_000)).toBe(false);
  expect(state.doc.length).toBe(first.length + 12);
});

it("caches a whitespace-only line's negative result for the same document", () => {
  const blank = " ".repeat(120_000);
  const state = unknownState(blank + "\nroot\n  child\nend");
  const trim = vi.spyOn(String.prototype, "trim");
  for (let i = 0; i < 6; i++) expect(foldable(state, 0, blank.length)).toBeNull();
  expect(trim.mock.contexts.filter((text) => String(text) === blank)).toHaveLength(1);
});

it.each([500_000, 500_001])("honors the existing character budget at %i without hiding a partial block", (size) => {
  const doc = "root\n  " + "x".repeat(size - 11) + "\nend\n  nested";
  const state = unknownState(doc);
  expect(foldable(state, 0, 4)).toEqual(size === 500_000 ? { from: 4, to: size - 4 } : null);
  const end = state.doc.line(3);
  expect(foldable(state, end.from, end.to)).toEqual({ from: end.to, to: doc.length });
  expect(state.doc.toString()).toBe(doc);
});

it("invalidates a cached blank-line result after it becomes a block header", () => {
  const state = unknownState("    \n  child\nend");
  expect(foldable(state, 0, 4)).toBeNull();
  const edited = state.update({ changes: { from: 0, to: 4, insert: "root" } }).state;
  expect(foldable(edited, 0, 4)).toEqual({ from: 4, to: 12 });
});

it("keeps completed nested blocks available when an ancestor exceeds the budget", () => {
  const state = unknownState("root\n  branch\n    leaf\n  sibling\n  " + "x".repeat(500_001) + "\nend");
  expect(foldable(state, 0, 4)).toBeNull();
  const branch = state.doc.line(2);
  expect(foldable(state, branch.from, branch.to)).toEqual({ from: branch.to, to: state.doc.line(3).to });
  const last = state.doc.line(5);
  expect(foldable(state, last.from, last.to)).toBeNull();
});

it("recomputes unknown indentation folds after tab size changes without document edits", async () => {
  const tabs = new Compartment();
  const { view } = editor("root\n\titem\n    child\nend", "notes.unknown", {
    extensions: tabs.of(EditorState.tabSize.of(4)),
  });
  await loaded(view);
  const item = view.state.doc.line(2);
  expect(foldable(view.state, item.from, item.to)).toBeNull();
  view.dispatch({ effects: tabs.reconfigure(EditorState.tabSize.of(2)) });
  expect(foldable(view.state, item.from, item.to)).toEqual({
    from: item.to,
    to: view.state.doc.line(3).to,
  });
});

it("yields during a large fold-all and cancels its unapplied ranges on editing", async () => {
  const { view } = editor("group\n  item\n".repeat(1000), "notes.unknown");
  await loaded(view);
  foldAllFileCode(view);
  await Promise.resolve();
  expect(view.dom.getAttribute("aria-busy")).toBe("true");
  expect(ranges(view)).toEqual([]);
  view.dispatch({ changes: { from: 0, insert: "changed " } });
  await settled(view);
  // Let the scheduled batch observe cancellation before checking its result.
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(ranges(view)).toEqual([]);
  expect(view.state.doc.toString().startsWith("changed group")).toBe(true);
});

it("preserves folded ranges and parsed language when a cached tab loses its view extensions", async () => {
  const { view, viewConfig, extensions } = editor('{\n "x": {\n  "y": 1\n }\n}');
  await loaded(view);
  foldAllFileCode(view);
  await settled(view);
  const before = ranges(view);
  const parser = view.state.facet(language);
  const snapshot = view.state.update({ effects: viewConfig.reconfigure([]) }).state;
  view.destroy();
  views.splice(views.indexOf(view), 1);
  const restored = new EditorView({
    parent: document.body,
    state: snapshot.update({ effects: viewConfig.reconfigure(extensions) }).state,
  });
  views.push(restored);
  expect(await awaitEditorLanguage(restored)).toBe(true);
  expect(restored.state.facet(language)).toBe(parser);
  expect(ranges(restored)).toEqual(before);
  expect(unfoldAllFileCode(restored)).toBe(true);
});

it("keeps read-only folding and automatically reveals a selection inside folded text", async () => {
  const { view } = editor('{\n "x": 1\n}', "sample.json", {
    extensions: [EditorState.readOnly.of(true), EditorView.editable.of(false)],
  });
  await loaded(view);
  foldFileCode(view);
  await settled(view);
  expect(ranges(view)).toHaveLength(1);
  view.dispatch({ selection: { anchor: view.state.doc.line(2).from + 2 } });
  expect(ranges(view)).toEqual([]);
  expect(undoDepth(view.state)).toBe(0);
});

async function delayedJson() {
  const descriptor = LanguageDescription.matchLanguageName(languages, "JSON")!;
  const support = await descriptor.load();
  let release!: () => void;
  const loading = new Promise<typeof support>((resolve) => {
    release = () => resolve(support);
  });
  vi.spyOn(descriptor, "load").mockReturnValue(loading);
  return { release };
}

it("cancels a pending fold when the document is edited before its language arrives", async () => {
  const { release } = await delayedJson();
  const { view } = editor('{\n "x": 1\n}');
  foldAllFileCode(view);
  expect(view.dom.getAttribute("aria-busy")).toBe("true");
  view.dispatch({ changes: { from: 0, insert: " " } });
  release();
  await loaded(view);
  await settled(view);
  expect(ranges(view)).toEqual([]);
});

it("unfold-all cancels an earlier fold waiting on language loading", async () => {
  const { release } = await delayedJson();
  const { view } = editor('{\n "x": 1\n}');
  foldAllFileCode(view);
  unfoldAllFileCode(view);
  release();
  await loaded(view);
  await settled(view);
  expect(ranges(view)).toEqual([]);
});

it("does not install a late JSON language after a rename to JavaScript", async () => {
  const { release } = await delayedJson();
  const { view, rename } = editor('{\n "x": 1\n}');
  const old = awaitEditorLanguage(view);
  foldAllFileCode(view);
  expect(view.dom.getAttribute("aria-busy")).toBe("true");
  rename("sample.js");
  expect(await awaitEditorLanguage(view)).toBe(true);
  expect(await old).toBe(false);
  expect(view.dom.getAttribute("aria-busy")).toBe("false");
  const parser = view.state.facet(language);
  expect(parser?.name).toBe("javascript");
  release();
  await Promise.resolve();
  expect(view.state.facet(language)).toBe(parser);
});

it("releases the view while a language is loading and rejects late readiness", async () => {
  const { release } = await delayedJson();
  const { view } = editor('{\n "x": 1\n}');
  const ready = awaitEditorLanguage(view);
  foldAllFileCode(view);
  view.destroy();
  views.splice(views.indexOf(view), 1);
  const dispatch = vi.spyOn(view, "dispatch");
  expect(await ready).toBe(false);
  release();
  await Promise.resolve();
  expect(dispatch).not.toHaveBeenCalled();
});

it("retries a failed language load on the next explicit command", async () => {
  const descriptor = LanguageDescription.matchLanguageName(languages, "JSON")!;
  const support = await descriptor.load();
  const load = vi
    .spyOn(descriptor, "load")
    .mockRejectedValueOnce(new Error("chunk unavailable"))
    .mockResolvedValue(support);
  const { view } = editor('{\n "x": 1\n}');
  expect(await awaitEditorLanguage(view)).toBe(false);
  foldAllFileCode(view);
  await settled(view);
  expect(load).toHaveBeenCalledTimes(2);
  expect(ranges(view)).toHaveLength(1);
});

function longNestedJson(objects: number) {
  const parts = Array.from({ length: objects }, (_, i) => {
    return `  "obj${i}": {\n    "a": ${i},\n    "b": {\n      "c": [${i}, ${i + 1}],\n      "d": {\n        "e": ${i}\n      }\n    }\n  }`;
  });
  return `{\n${parts.join(",\n")}\n}`;
}

function deepJson(depth: number, width: number): string {
  if (depth === 0) return '"leaf"';
  const kids = Array.from({ length: width }, (_, i) => {
    const nested = deepJson(depth - 1, Math.max(1, width - 1)).replace(/\n/g, "\n  ");
    return `  "k${i}": ${nested}`;
  });
  return `{\n${kids.join(",\n")}\n}`;
}

function countBracketOpeners(doc: string) {
  return doc.split("\n").filter((line) => /[\[{]\s*$/.test(line.trimEnd())).length;
}

it("documents that an incomplete Lezer tree hides fold ranges past the parse frontier", async () => {
  const text = longNestedJson(800);
  const openers = countBracketOpeners(text);
  expect(openers).toBeGreaterThan(2000);
  const descriptor = LanguageDescription.matchLanguageName(languages, "JSON")!;
  const support = await descriptor.load();
  const state = EditorState.create({ doc: text, extensions: [support] });
  expect(syntaxTree(state).length).toBeLessThan(state.doc.length);
  expect(countFoldableLines(state)).toBeLessThan(openers);
});

it("exposes a fold marker for every nested block in a long JSON file after parsing catches up", async () => {
  const text = longNestedJson(800);
  const openers = countBracketOpeners(text);
  const { view } = editor(text);
  expect(await awaitEditorFoldingParsed(view)).toBe(true);
  expect(countFoldableLines(view.state)).toBe(openers);
  expect(view.dom.querySelectorAll(".cm-foldGutter .cm-foldMarker-open").length).toBeGreaterThan(0);
  expect(view.dom.querySelector(".cm-foldMarker svg")).toBeTruthy();
});

it("keeps fold markers for deep nesting and mixed code after the tree is complete", async () => {
  const json = deepJson(8, 3);
  const { view: jsonView } = editor(json);
  expect(await awaitEditorFoldingParsed(jsonView)).toBe(true);
  expect(countFoldableLines(jsonView.state)).toBe(countBracketOpeners(json));

  const source = [
    "function outer(a) {",
    "  /* block",
    "     comment */",
    "  function inner(b) {",
    "    const nest = {",
    "      list: [",
    "        1,",
    "        { deep: true }",
    "      ]",
    "    };",
    "    return nest;",
    "  }",
    "  return inner(a);",
    "}",
  ].join("\n");
  const { view } = editor(source, "sample.js");
  expect(await awaitEditorFoldingParsed(view)).toBe(true);
  expect(countFoldableLines(view.state)).toBeGreaterThanOrEqual(4);
  foldAllFileCode(view);
  await settled(view);
  expect(ranges(view).length).toBeGreaterThanOrEqual(4);
  const placeholder = view.dom.querySelector(".cm-foldPlaceholder");
  expect(placeholder?.textContent).toMatch(/…/);
});
