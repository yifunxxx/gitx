import { describe, expect, it } from "vitest";
import { Text } from "@codemirror/state";
import {
  commentPrefixForLanguage,
  detectLanguage,
  extractWordAt,
  findActiveParagraphLines,
  findMatchingBracket,
  tokenizeLine,
} from "./lightweightHighlight";

describe("lightweightHighlight", () => {
  it("detects common code, config, and markdown languages from file paths", () => {
    expect(detectLanguage("src/app.ts")).toBe("ts");
    expect(detectLanguage("src-tauri/src/main.rs")).toBe("rust");
    expect(detectLanguage("scripts/build.py")).toBe("python");
    expect(detectLanguage("package.json")).toBe("json");
    expect(detectLanguage("src/App.vue")).toBe("html");
    expect(detectLanguage("styles/tokens.css")).toBe("css");
    expect(detectLanguage("Cargo.toml")).toBe("yaml");
    expect(detectLanguage("Dockerfile")).toBe("shell");
    expect(detectLanguage("schema.sql")).toBe("sql");
    expect(detectLanguage("README.md")).toBe("markdown");
    expect(detectLanguage("notes.txt")).toBe("plain");
    expect(commentPrefixForLanguage("ts")).toBe("//");
    expect(commentPrefixForLanguage("python")).toBe("#");
    expect(commentPrefixForLanguage("sql")).toBe("--");
  });

  it("tokenizes TypeScript, Rust, JSON, and Markdown lines accurately", () => {
    const ts = tokenizeLine('const count: MyType = compute(42) + obj.prop; // note', "ts");
    const tsKinds = ts.tokens.map((t) => t.kind);
    expect(tsKinds).toContain("keyword");
    expect(tsKinds).toContain("type");
    expect(tsKinds).toContain("function");
    expect(tsKinds).toContain("number");
    expect(tsKinds).toContain("property");
    expect(tsKinds).toContain("comment");

    const rust = tokenizeLine("pub fn parse<'a>(input: &'a str) { println!(\"ok\"); }", "rust");
    expect(rust.tokens.some((t) => t.kind === "keyword")).toBe(true);
    expect(rust.tokens.some((t) => t.kind === "type")).toBe(true);
    expect(rust.tokens.some((t) => t.kind === "function")).toBe(true);
    expect(rust.tokens.some((t) => t.kind === "string")).toBe(true);

    const json = tokenizeLine('  "name": "gitx",', "json");
    expect(json.tokens.map((t) => t.kind)).toEqual(["property", "string"]);

    const mdHead = tokenizeLine("## Section Title", "markdown");
    expect(mdHead.tokens).toEqual([{ from: 0, to: 16, kind: "heading" }]);
    const mdFenceOpen = tokenizeLine("```ts", "markdown", false);
    expect(mdFenceOpen.inBlockComment).toBe(true);
    const mdFenceBody = tokenizeLine("const x = 1;", "markdown", true);
    expect(mdFenceBody.inBlockComment).toBe(true);
    expect(mdFenceBody.tokens[0]?.kind).toBe("string");
  });

  it("tracks multi-line block comments and skips oversized minified lines", () => {
    const open = tokenizeLine("const a = 1; /* start", "ts", false);
    expect(open.inBlockComment).toBe(true);
    const mid = tokenizeLine("still comment", "ts", true);
    expect(mid.inBlockComment).toBe(true);
    expect(mid.tokens).toEqual([{ from: 0, to: 13, kind: "comment" }]);
    const close = tokenizeLine("end */ return a;", "ts", true);
    expect(close.inBlockComment).toBe(false);
    expect(close.tokens.some((t) => t.kind === "keyword")).toBe(true);

    const huge = "a".repeat(5000);
    expect(tokenizeLine(huge, "ts").tokens).toEqual([]);
  });

  it("identifies multi-line contiguous paragraphs separated by blank lines", () => {
    const doc = Text.of([
      "single line",
      "",
      "para line 1",
      "para line 2",
      "para line 3",
      "",
      "tail",
    ]);
    expect(findActiveParagraphLines(doc, 1)).toBeNull();
    expect(findActiveParagraphLines(doc, 2)).toBeNull();
    expect(findActiveParagraphLines(doc, 4)).toEqual({ fromLine: 3, toLine: 5 });
    expect(findActiveParagraphLines(doc, 7)).toBeNull();
  });

  it("finds matching brackets in both directions and extracts words under caret", () => {
    const doc = Text.of(["function foo(a, [b, { c }]) {}"]);
    const openParen = doc.toString().indexOf("(");
    const closeParen = doc.toString().indexOf(")");
    expect(findMatchingBracket(doc, openParen)).toEqual([openParen, closeParen]);
    expect(findMatchingBracket(doc, closeParen + 1)).toEqual([openParen, closeParen]);

    const word = extractWordAt(doc, 10); // inside "foo"
    expect(word?.word).toBe("foo");
  });
});
