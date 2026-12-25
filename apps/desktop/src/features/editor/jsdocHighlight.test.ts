import { afterEach, expect, it } from "vitest";
import { EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  lightweightEditorHighlights,
  SyntaxBlockContext,
  tokenizeLine,
} from "./lightweightHighlight";

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((view) => view.destroy()));

const jsdoc = [
  "const initSceneTree = treeData => {",
  "  return treeData;",
  "}",
  "",
  "/**",
  " * 加载场景内数据",
  " */",
  "const loadMain = sceneInfo => {",
  "  if (sceneInfo) return sceneInfo;",
  "}",
];

function scan(lines: string[], lang: "ts" | "html") {
  let block: ReturnType<typeof tokenizeLine>["inBlockComment"] = false;
  return lines.map((line) => {
    const result = tokenizeLine(line, lang, block);
    block = result.inBlockComment;
    return result;
  });
}

function editor(doc: string, filePath: string) {
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      extensions: [
        lightweightEditorHighlights({
          filePath,
          activeLine: false,
          paragraph: false,
          wordMatch: false,
          brackets: false,
        }),
      ],
    }),
  });
  views.push(view);
  return view;
}

it.each(["js", "html"] as const)("closes a JSDoc block in %s and restores the following code", (kind) => {
  const lang = kind === "js" ? "ts" : "html";
  const results = scan(jsdoc, lang);
  expect(results[4]?.tokens).toEqual([{ from: 0, to: 3, kind: "comment" }]);
  expect(results[6]?.inBlockComment).toBe(false);
  expect(results[7]?.tokens.some((token) => token.kind === "keyword")).toBe(true);

  const view = editor(jsdoc.join("\n"), kind === "js" ? "scene.js" : "Scene.vue");
  expect(view.dom.querySelectorAll(".cm-tok-comment")).toHaveLength(3);
  expect(Array.from(view.dom.querySelectorAll(".cm-tok-comment"), (node) => node.textContent)).toEqual([
    "/**",
    " * 加载场景内数据",
    " */",
  ]);
  const loadMain = Array.from(view.dom.querySelectorAll(".cm-line")).find((node) =>
    node.textContent?.includes("loadMain"),
  );
  expect(loadMain?.querySelector(".cm-tok-keyword")?.textContent).toBe("const");
  expect(loadMain?.querySelector(".cm-tok-comment")).toBeNull();
});

it("keeps ordinary block comments, unclosed JSDoc, and an inner star-slash from painting later code", () => {
  expect(scan(["/*", "plain", "*/", "const after = 1;"], "html").at(-1)?.tokens[0]?.kind).toBe("keyword");
  expect(scan(["/**", "still open", "const leaked = 1;"], "html").at(-1)?.inBlockComment).toBe(true);
  expect(scan(["/**", "still open", "const leaked = 1;"], "html").at(-1)?.tokens).toEqual([
    { from: 0, to: 17, kind: "comment" },
  ]);

  const closed = tokenizeLine("note */ const after = 1;", "html", true);
  expect(closed.inBlockComment).toBe(false);
  expect(closed.tokens.some((token) => token.kind === "keyword")).toBe(true);

  const htmlComment = tokenizeLine("keep */ inside", "html", "html");
  expect(htmlComment.inBlockComment).toBe("html");
  expect(htmlComment.tokens).toEqual([{ from: 0, to: 14, kind: "comment" }]);
  expect(tokenizeLine("end --> const after = 1;", "html", "html").tokens.some((token) => token.kind === "keyword")).toBe(
    true,
  );
});

it("tracks Vue script context after a distant JSDoc block", () => {
  const doc = Text.of(["<!-- header -->", "/**", ...Array(80).fill(" * body"), "*/", "const loadMain = 1;"]);
  const context = new SyntaxBlockContext("html");
  expect(context.before(doc, 3)).toBe(true);
  expect(context.before(doc, 84)).toBe(false);
  expect(tokenizeLine(doc.line(84).text, "html", context.before(doc, 84)).tokens[0]?.kind).toBe("keyword");
});

it("does not treat a star-slash inside an HTML comment as the slash-star closer", () => {
  const view = editor("<!--\nkeep */ inside\n-->\nconst after = 1;\n", "page.html");
  const after = Array.from(view.dom.querySelectorAll(".cm-line")).find((node) => node.textContent?.includes("after"));
  expect(after?.querySelector(".cm-tok-keyword")?.textContent).toBe("const");
  expect(
    Array.from(view.dom.querySelectorAll(".cm-line")).find((node) => node.textContent?.includes("keep */ inside"))
      ?.querySelector(".cm-tok-comment")?.textContent,
  ).toBe("keep */ inside");
});
