import { RangeSetBuilder, type ChangeDesc, type Extension, type Range, type Text } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  highlightActiveLine,
  highlightActiveLineGutter,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";

export type EditorLanguage =
  | "ts"
  | "rust"
  | "clike"
  | "python"
  | "json"
  | "css"
  | "html"
  | "yaml"
  | "shell"
  | "sql"
  | "markdown"
  | "plain";

export type TokenKind =
  | "comment"
  | "string"
  | "keyword"
  | "type"
  | "number"
  | "function"
  | "property"
  | "operator"
  | "tag"
  | "attr"
  | "heading"
  | "quote";

export type TokenSpan = { from: number; to: number; kind: TokenKind };

/** Slash-star blocks stay true; HTML comments use "html" so a star-slash cannot close them. */
export type BlockCommentState = boolean | "html";

const MAX_LINE_LEN = 4000;
const MAX_PARAGRAPH_RADIUS = 40;
const MAX_PARAGRAPH_CACHE = 128;
const MAX_BRACKET_SCAN = 4000;
const MAX_WORD_MATCHES = 200;
const MAX_WORD_LENGTH = 120;

const EXT_MAP: Record<string, EditorLanguage> = {
  ts: "ts",
  tsx: "ts",
  mts: "ts",
  cts: "ts",
  js: "ts",
  jsx: "ts",
  mjs: "ts",
  cjs: "ts",
  rs: "rust",
  java: "clike",
  kt: "clike",
  kts: "clike",
  cs: "clike",
  c: "clike",
  h: "clike",
  cc: "clike",
  cpp: "clike",
  cxx: "clike",
  hpp: "clike",
  go: "clike",
  swift: "clike",
  dart: "clike",
  php: "clike",
  py: "python",
  pyi: "python",
  rb: "python",
  json: "json",
  jsonc: "json",
  css: "css",
  scss: "css",
  less: "css",
  html: "html",
  htm: "html",
  xml: "html",
  svg: "html",
  vue: "html",
  svelte: "html",
  yml: "yaml",
  yaml: "yaml",
  toml: "yaml",
  ini: "yaml",
  cfg: "yaml",
  conf: "yaml",
  env: "yaml",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  ps1: "shell",
  psm1: "shell",
  bat: "shell",
  cmd: "shell",
  sql: "sql",
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
};

const KEYWORDS: Record<EditorLanguage, Set<string>> = {
  ts: new Set([
    "as", "async", "await", "break", "case", "catch", "class", "const", "continue", "debugger",
    "declare", "default", "delete", "do", "else", "enum", "export", "extends", "false", "finally",
    "for", "from", "function", "get", "if", "implements", "import", "in", "infer", "instanceof",
    "interface", "is", "keyof", "let", "namespace", "new", "null", "of", "override", "private",
    "protected", "public", "readonly", "return", "satisfies", "set", "static", "super", "switch",
    "this", "throw", "true", "try", "type", "typeof", "undefined", "var", "void", "while", "yield",
  ]),
  rust: new Set([
    "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else", "enum", "extern",
    "false", "fn", "for", "if", "impl", "in", "let", "loop", "match", "mod", "move", "mut", "pub",
    "ref", "return", "self", "Self", "static", "struct", "super", "trait", "true", "type", "unsafe",
    "use", "where", "while",
  ]),
  clike: new Set([
    "abstract", "auto", "bool", "break", "case", "catch", "char", "class", "const", "continue",
    "default", "defer", "do", "double", "else", "enum", "export", "extends", "extern", "false",
    "final", "finally", "float", "for", "func", "go", "goto", "if", "implements", "import", "in",
    "inline", "int", "interface", "internal", "long", "map", "namespace", "new", "nil", "null",
    "override", "package", "private", "protected", "public", "range", "return", "select", "short",
    "signed", "sizeof", "static", "struct", "super", "switch", "template", "this", "throw",
    "throws", "true", "try", "type", "typedef", "typename", "unsigned", "using", "val", "var",
    "virtual", "void", "volatile", "while",
  ]),
  python: new Set([
    "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del", "elif",
    "else", "end", "except", "False", "finally", "for", "from", "global", "if", "import", "in",
    "is", "lambda", "match", "None", "nonlocal", "not", "or", "pass", "raise", "return", "self",
    "True", "try", "while", "with", "yield",
  ]),
  json: new Set(["true", "false", "null"]),
  css: new Set([
    "important", "from", "to", "and", "not", "only", "or", "none", "auto", "inherit", "initial",
    "unset", "transparent", "currentColor",
  ]),
  html: new Set([
    "as", "async", "await", "const", "default", "else", "export", "false", "for", "from",
    "function", "if", "import", "in", "interface", "let", "null", "of", "return", "true", "type",
    "undefined", "var", "while",
  ]),
  yaml: new Set(["true", "false", "null", "yes", "no", "on", "off"]),
  shell: new Set([
    "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while", "until", "case",
    "esac", "function", "return", "local", "export", "readonly", "set", "unset", "true", "false",
    "param", "foreach", "switch", "try", "catch", "finally", "throw",
  ]),
  sql: new Set([
    "select", "from", "where", "insert", "into", "values", "update", "set", "delete", "create",
    "table", "index", "view", "drop", "alter", "add", "join", "inner", "left", "right", "outer",
    "on", "as", "and", "or", "not", "in", "is", "null", "order", "by", "group", "having", "limit",
    "offset", "distinct", "union", "all", "case", "when", "then", "else", "end", "asc", "desc",
    "true", "false", "primary", "key", "foreign", "references", "default", "exists",
  ]),
  markdown: new Set(),
  plain: new Set(),
};

export function detectLanguage(filePath?: string | null): EditorLanguage {
  if (!filePath) return "plain";
  const base = filePath.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (base === "dockerfile" || base.endsWith(".dockerfile")) return "shell";
  if (base === "makefile" || base === "cargo.lock") return "yaml";
  const dot = base.lastIndexOf(".");
  if (dot < 0) return "plain";
  return EXT_MAP[base.slice(dot + 1)] ?? "plain";
}

export function commentPrefixForLanguage(lang: EditorLanguage): string {
  switch (lang) {
    case "python":
    case "yaml":
    case "shell":
      return "#";
    case "sql":
      return "--";
    default:
      return "//";
  }
}

function isIdentStart(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (
    (c >= 65 && c <= 90) ||
    (c >= 97 && c <= 122) ||
    c === 95 ||
    c === 36 ||
    // FEFF is a BOM/whitespace separator, not part of an identifier.
    (c >= 0x4e00 && c !== 0xfeff)
  );
}

function isIdentPart(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (
    isIdentStart(ch) ||
    (c >= 48 && c <= 57)
  );
}

function isDigit(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return c >= 48 && c <= 57;
}

function tokenizeMarkdownLine(line: string, inFence: boolean): { tokens: TokenSpan[]; inBlockComment: BlockCommentState } {
  const trimmed = line.trimStart();
  if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
    return {
      tokens: [{ from: 0, to: line.length, kind: "comment" }],
      inBlockComment: !inFence,
    };
  }
  if (inFence) {
    return {
      tokens: line.length ? [{ from: 0, to: line.length, kind: "string" }] : [],
      inBlockComment: true,
    };
  }
  if (/^\s*#{1,6}\s/.test(line)) {
    return { tokens: [{ from: 0, to: line.length, kind: "heading" }], inBlockComment: false };
  }
  if (/^\s*>\s?/.test(line)) {
    return { tokens: [{ from: 0, to: line.length, kind: "quote" }], inBlockComment: false };
  }
  const tokens: TokenSpan[] = [];
  const listMatch = /^(\s*(?:[-*+]|\d+\.)\s)/.exec(line);
  let i = 0;
  if (listMatch) {
    tokens.push({ from: 0, to: listMatch[1]!.length, kind: "keyword" });
    i = listMatch[1]!.length;
  }
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === "`") {
      const end = line.indexOf("`", i + 1);
      if (end > i) {
        tokens.push({ from: i, to: end + 1, kind: "string" });
        i = end + 1;
        continue;
      }
    }
    if ((ch === "*" && line[i + 1] === "*") || (ch === "_" && line[i + 1] === "_")) {
      const delim = ch + ch;
      const end = line.indexOf(delim, i + 2);
      if (end > i + 1) {
        tokens.push({ from: i, to: end + 2, kind: "keyword" });
        i = end + 2;
        continue;
      }
    }
    if (ch === "[") {
      const closeBracket = line.indexOf("](", i + 1);
      const closeParen = closeBracket > 0 ? line.indexOf(")", closeBracket + 2) : -1;
      if (closeBracket > 0 && closeParen > closeBracket) {
        tokens.push({ from: i, to: closeBracket + 1, kind: "function" });
        tokens.push({ from: closeBracket + 1, to: closeParen + 1, kind: "type" });
        i = closeParen + 1;
        continue;
      }
    }
    i += 1;
  }
  return { tokens, inBlockComment: false };
}

function tokenizeYamlLine(line: string): TokenSpan[] {
  const tokens: TokenSpan[] = [];
  const trimmed = line.trimStart();
  if (!trimmed) return tokens;
  if (trimmed.startsWith("#") || trimmed.startsWith(";")) {
    tokens.push({ from: line.length - trimmed.length, to: line.length, kind: "comment" });
    return tokens;
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    tokens.push({ from: line.length - trimmed.length, to: line.length, kind: "heading" });
    return tokens;
  }
  const kv = /^(\s*(?:-\s+)?)([A-Za-z0-9_.-]+)(\s*[:=])/.exec(line);
  let i = 0;
  if (kv) {
    const keyStart = kv[1]!.length;
    const keyEnd = keyStart + kv[2]!.length;
    tokens.push({ from: keyStart, to: keyEnd, kind: "property" });
    tokens.push({ from: keyEnd, to: keyEnd + kv[3]!.length, kind: "operator" });
    i = keyEnd + kv[3]!.length;
  }
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === "#" && (i === 0 || line[i - 1] === " " || line[i - 1] === "\t")) {
      tokens.push({ from: i, to: line.length, kind: "comment" });
      break;
    }
    if (ch === '"' || ch === "'") {
      const start = i++;
      while (i < line.length) {
        if (line[i] === "\\" && ch === '"') {
          i = Math.min(i + 2, line.length);
          continue;
        }
        if (line[i] === ch) {
          i += 1;
          break;
        }
        i += 1;
      }
      tokens.push({ from: start, to: i, kind: "string" });
      continue;
    }
    if (isDigit(ch) || (ch === "-" && i + 1 < line.length && isDigit(line[i + 1]!))) {
      const start = i++;
      while (i < line.length && /[0-9._eE+-]/.test(line[i]!)) i += 1;
      tokens.push({ from: start, to: i, kind: "number" });
      continue;
    }
    if (isIdentStart(ch)) {
      const start = i++;
      while (i < line.length && isIdentPart(line[i]!)) i += 1;
      const word = line.slice(start, i);
      if (KEYWORDS.yaml.has(word.toLowerCase())) {
        tokens.push({ from: start, to: i, kind: "keyword" });
      }
      continue;
    }
    i += 1;
  }
  return tokens;
}

function blockCommentCloseToken(state: BlockCommentState): string {
  return state === "html" ? "-->" : "*/";
}

export function tokenizeLine(
  line: string,
  lang: EditorLanguage,
  inBlockComment: BlockCommentState = false,
): { tokens: TokenSpan[]; inBlockComment: BlockCommentState } {
  if (lang === "plain" || !line || line.length > MAX_LINE_LEN) {
    return { tokens: [], inBlockComment };
  }
  if (lang === "markdown") return tokenizeMarkdownLine(line, !!inBlockComment);
  if (lang === "yaml") return { tokens: tokenizeYamlLine(line), inBlockComment: false };

  const tokens: TokenSpan[] = [];
  const keywords = KEYWORDS[lang];
  const supportsSlashComment =
    lang === "ts" || lang === "rust" || lang === "clike" || lang === "json" || lang === "css" || lang === "html";
  const supportsHashComment = lang === "python" || lang === "shell";
  const supportsDashComment = lang === "sql";
  const supportsBlockComment = supportsSlashComment || lang === "sql";
  const isHtml = lang === "html";

  let i = 0;
  let block = inBlockComment;

  while (i < line.length) {
    if (block) {
      const endToken = blockCommentCloseToken(block);
      const end = line.indexOf(endToken, i);
      if (end < 0) {
        tokens.push({ from: i, to: line.length, kind: "comment" });
        return { tokens, inBlockComment: block };
      }
      tokens.push({ from: i, to: end + endToken.length, kind: "comment" });
      i = end + endToken.length;
      block = false;
      continue;
    }

    const ch = line[i]!;
    const next = line[i + 1] ?? "";

    // HTML comments
    if (isHtml && line.startsWith("<!--", i)) {
      const end = line.indexOf("-->", i + 4);
      if (end < 0) {
        tokens.push({ from: i, to: line.length, kind: "comment" });
        return { tokens, inBlockComment: "html" };
      }
      tokens.push({ from: i, to: end + 3, kind: "comment" });
      i = end + 3;
      continue;
    }

    // Block comment /* ... */
    if (supportsBlockComment && ch === "/" && next === "*") {
      const end = line.indexOf("*/", i + 2);
      if (end < 0) {
        tokens.push({ from: i, to: line.length, kind: "comment" });
        return { tokens, inBlockComment: true };
      }
      tokens.push({ from: i, to: end + 2, kind: "comment" });
      i = end + 2;
      continue;
    }

    // Line comments
    if (
      (supportsSlashComment && ch === "/" && next === "/") ||
      (supportsHashComment && ch === "#") ||
      (supportsDashComment && ch === "-" && next === "-")
    ) {
      tokens.push({ from: i, to: line.length, kind: "comment" });
      break;
    }

    // HTML / Vue tags like <div, </div, <MyComp
    if (isHtml && ch === "<" && (next === "/" || isIdentStart(next))) {
      const start = i;
      i += next === "/" ? 2 : 1;
      while (i < line.length && /[A-Za-z0-9_:-]/.test(line[i]!)) i += 1;
      tokens.push({ from: start, to: i, kind: "tag" });
      continue;
    }

    // CSS @rules & #hex
    if (lang === "css" && ch === "@") {
      const start = i++;
      while (i < line.length && /[A-Za-z0-9_-]/.test(line[i]!)) i += 1;
      tokens.push({ from: start, to: i, kind: "keyword" });
      continue;
    }
    if (lang === "css" && ch === "#" && /[0-9a-fA-F]/.test(next)) {
      const start = i++;
      while (i < line.length && /[0-9a-fA-F]/.test(line[i]!)) i += 1;
      tokens.push({ from: start, to: i, kind: "number" });
      continue;
    }

    // Strings
    if (ch === '"' || ch === "'" || (ch === "`" && (lang === "ts" || lang === "html" || lang === "shell"))) {
      // Rust lifetime like 'a — avoid treating as unclosed string
      if (lang === "rust" && ch === "'" && isIdentStart(next) && line[i + 2] !== "'") {
        const start = i++;
        while (i < line.length && isIdentPart(line[i]!)) i += 1;
        tokens.push({ from: start, to: i, kind: "type" });
        continue;
      }
      const quote = ch;
      const start = i++;
      while (i < line.length) {
        if (line[i] === "\\") {
          i = Math.min(i + 2, line.length);
          continue;
        }
        if (line[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      // JSON property keys: "key":
      if (lang === "json") {
        let k = i;
        while (k < line.length && (line[k] === " " || line[k] === "\t")) k += 1;
        tokens.push({ from: start, to: i, kind: line[k] === ":" ? "property" : "string" });
      } else {
        tokens.push({ from: start, to: i, kind: "string" });
      }
      continue;
    }

    // Numbers
    if (isDigit(ch)) {
      const start = i++;
      while (i < line.length && /[0-9a-fA-FxXoObB._eE]/.test(line[i]!)) i += 1;
      tokens.push({ from: start, to: i, kind: "number" });
      continue;
    }

    // Decorators / attributes (#[...] or @decorator)
    if ((lang === "ts" || lang === "python" || lang === "clike") && ch === "@" && isIdentStart(next)) {
      const start = i++;
      while (i < line.length && isIdentPart(line[i]!)) i += 1;
      tokens.push({ from: start, to: i, kind: "attr" });
      continue;
    }

    // Identifiers, keywords, types, functions, properties
    if (isIdentStart(ch)) {
      const start = i++;
      while (i < line.length && (isIdentPart(line[i]!) || (lang === "css" && line[i] === "-"))) i += 1;
      const word = line.slice(start, i);
      const lookup = lang === "sql" ? word.toLowerCase() : word;
      if (keywords.has(lookup)) {
        tokens.push({ from: start, to: i, kind: "keyword" });
      } else if (isHtml && line[i] === "=") {
        tokens.push({ from: start, to: i, kind: "attr" });
      } else if (lang === "css" && line[i] === ":") {
        tokens.push({ from: start, to: i, kind: "property" });
      } else if (line[i] === "(" || (lang === "rust" && line[i] === "!")) {
        tokens.push({ from: start, to: i, kind: "function" });
      } else if (start > 0 && line[start - 1] === ".") {
        tokens.push({ from: start, to: i, kind: "property" });
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1) {
        tokens.push({ from: start, to: i, kind: "type" });
      }
      continue;
    }

    i += 1;
  }

  return { tokens, inBlockComment: block };
}

const TOKEN_DECO: Record<TokenKind, Decoration> = {
  comment: Decoration.mark({ class: "cm-tok-comment" }),
  string: Decoration.mark({ class: "cm-tok-string" }),
  keyword: Decoration.mark({ class: "cm-tok-keyword" }),
  type: Decoration.mark({ class: "cm-tok-type" }),
  number: Decoration.mark({ class: "cm-tok-number" }),
  function: Decoration.mark({ class: "cm-tok-function" }),
  property: Decoration.mark({ class: "cm-tok-property" }),
  operator: Decoration.mark({ class: "cm-tok-operator" }),
  tag: Decoration.mark({ class: "cm-tok-tag" }),
  attr: Decoration.mark({ class: "cm-tok-attr" }),
  heading: Decoration.mark({ class: "cm-tok-heading" }),
  quote: Decoration.mark({ class: "cm-tok-quote" }),
};

const PARAGRAPH_LINE = Decoration.line({ class: "cm-active-paragraph" });
const WORD_MATCH = Decoration.mark({ class: "cm-word-match" });
const BRACKET_MATCH = Decoration.mark({ class: "cm-bracket-match" });

// View-owned and bounded: retain only positions and booleans, never old line
// strings. Reuse exact whitespace classification across cursor/viewport updates
// and unrelated edits; joining/splitting or touching a line invalidates it.
class ParagraphBlankLines {
  private doc: Text | null = null;
  private lines = new Map<number, { to: number; blank: boolean }>();

  update(doc: Text, changes?: ChangeDesc) {
    if (this.doc === doc) return;
    if (!this.doc || !changes) this.lines.clear();
    else {
      const next = new Map<number, { to: number; blank: boolean }>();
      for (const [from, line] of this.lines) {
        if (changes.touchesRange(from, line.to)) continue;
        next.set(changes.mapPos(from), { to: changes.mapPos(line.to), blank: line.blank });
      }
      this.lines = next;
    }
    this.doc = doc;
  }

  isBlank(lineNumber: number): boolean {
    const line = this.doc!.line(lineNumber);
    const cached = this.lines.get(line.from);
    if (cached?.to === line.to) return cached.blank;
    const blank = !line.text.trim();
    if (this.lines.size >= MAX_PARAGRAPH_CACHE) this.lines.delete(this.lines.keys().next().value!);
    this.lines.set(line.from, { to: line.to, blank });
    return blank;
  }
}

/**
 * Find the contiguous non-empty paragraph (separated by blank lines) containing `lineNumber`.
 * Returns null for blank lines or single-line blocks (already highlighted by activeLine).
 */
export function findActiveParagraphLines(
  doc: Text,
  lineNumber: number,
  isBlank: (lineNumber: number) => boolean = (number) => !doc.line(number).text.trim(),
): { fromLine: number; toLine: number } | null {
  if (lineNumber < 1 || lineNumber > doc.lines) return null;
  if (isBlank(lineNumber)) return null;

  let fromLine = lineNumber;
  const minLine = Math.max(1, lineNumber - MAX_PARAGRAPH_RADIUS);
  while (fromLine > minLine && !isBlank(fromLine - 1)) {
    fromLine -= 1;
  }

  let toLine = lineNumber;
  const maxLine = Math.min(doc.lines, lineNumber + MAX_PARAGRAPH_RADIUS);
  while (toLine < maxLine && !isBlank(toLine + 1)) {
    toLine += 1;
  }

  if (fromLine === toLine) return null;
  return { fromLine, toLine };
}

const OPEN_TO_CLOSE: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const CLOSE_TO_OPEN: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

/** Locate a matching bracket pair adjacent to `pos` within a bounded window. */
export function findMatchingBracket(doc: Text, pos: number): [number, number] | null {
  const len = doc.length;
  const candidates = [pos - 1, pos];
  for (const idx of candidates) {
    if (idx < 0 || idx >= len) continue;
    const ch = doc.sliceString(idx, idx + 1);
    if (OPEN_TO_CLOSE[ch]) {
      const target = OPEN_TO_CLOSE[ch]!;
      const limit = Math.min(len, idx + MAX_BRACKET_SCAN);
      const slice = doc.sliceString(idx, limit);
      let depth = 0;
      for (let i = 0; i < slice.length; i++) {
        if (slice[i] === ch) depth += 1;
        else if (slice[i] === target) {
          depth -= 1;
          if (depth === 0) return [idx, idx + i];
        }
      }
      return null;
    }
    if (CLOSE_TO_OPEN[ch]) {
      const target = CLOSE_TO_OPEN[ch]!;
      const start = Math.max(0, idx - MAX_BRACKET_SCAN);
      const slice = doc.sliceString(start, idx + 1);
      let depth = 0;
      for (let i = slice.length - 1; i >= 0; i--) {
        if (slice[i] === ch) depth += 1;
        else if (slice[i] === target) {
          depth -= 1;
          if (depth === 0) return [start + i, idx];
        }
      }
      return null;
    }
  }
  return null;
}

const WORD_CHAR_RE = /[\w$\u4e00-\u9fa5]/;
const PURE_WORD_RE = /^[\w$\u4e00-\u9fa5]+$/;

export function extractWordAt(doc: Text, pos: number): { from: number; to: number; word: string } | null {
  const line = doc.lineAt(pos);
  const offset = pos - line.from;
  const text = line.text;
  let start = offset;
  let end = offset;
  while (start > 0 && WORD_CHAR_RE.test(text[start - 1]!)) {
    start -= 1;
    if (end - start > MAX_WORD_LENGTH) return null;
  }
  while (end < text.length && WORD_CHAR_RE.test(text[end]!)) {
    end += 1;
    if (end - start > MAX_WORD_LENGTH) return null;
  }
  if (end <= start) return null;
  const word = text.slice(start, end);
  return { from: line.from + start, to: line.from + end, word };
}

function findWordMatchesInVisibleRanges(view: EditorView): { from: number; to: number }[] {
  const state = view.state;
  const sel = state.selection.main;
  let needle = "";
  let wholeWord = true;
  let excludeFrom = -1;
  let excludeTo = -1;

  if (!sel.empty) {
    if (sel.to - sel.from > MAX_WORD_LENGTH) return [];
    const selected = state.sliceDoc(sel.from, sel.to);
    if (!selected.trim() || selected.includes("\n") || selected.includes("\r")) return [];
    needle = selected;
    wholeWord = PURE_WORD_RE.test(selected);
    excludeFrom = sel.from;
    excludeTo = sel.to;
  } else {
    const wordAt = extractWordAt(state.doc, sel.head);
    if (!wordAt || wordAt.word.length < 2) return [];
    needle = wordAt.word;
    wholeWord = true;
  }

  const hits: { from: number; to: number }[] = [];
  for (const { from, to } of view.visibleRanges) {
    const startLine = state.doc.lineAt(from).number;
    const endLine = state.doc.lineAt(to).number;
    for (let ln = startLine; ln <= endLine; ln++) {
      const line = state.doc.line(ln);
      if (line.text.length > MAX_LINE_LEN) continue;
      let idx = line.text.indexOf(needle);
      while (idx >= 0) {
        const matchFrom = line.from + idx;
        const matchTo = matchFrom + needle.length;
        const beforeOk = !wholeWord || idx === 0 || !WORD_CHAR_RE.test(line.text[idx - 1]!);
        const afterOk =
          !wholeWord || idx + needle.length >= line.text.length || !WORD_CHAR_RE.test(line.text[idx + needle.length]!);
        if (beforeOk && afterOk && !(matchFrom === excludeFrom && matchTo === excludeTo)) {
          hits.push({ from: matchFrom, to: matchTo });
          if (hits.length >= MAX_WORD_MATCHES) return hits;
        }
        idx = line.text.indexOf(needle, idx + Math.max(1, needle.length));
      }
    }
  }
  // When cursor has no selection, require at least 2 occurrences so a unique word isn't noisy.
  if (sel.empty && hits.length < 2) return [];
  return hits;
}

// Boolean languages keep a two-bit transition for the two incoming states.
// HTML/Vue also tracks `<!-- -->` separately from `/* */`, so those summaries
// store a 2-bit outgoing state for each of the three incoming states.
const IDENTITY_BLOCK_STATE = 2;
const HTML_IDENTITY_BLOCK_STATE = 0 | (1 << 2) | (2 << 4);
const syntaxBlockSummaries = new Map<EditorLanguage, WeakMap<Text, number>>();
function composeBlockStates(first: number, next: number) {
  return ((next >> (first & 1)) & 1) | (((next >> (first >> 1)) & 1) << 1);
}
function composeHtmlBlockStates(first: number, next: number) {
  let result = 0;
  for (let incoming = 0; incoming < 3; incoming++) {
    const mid = (first >> (incoming * 2)) & 3;
    result |= ((next >> (mid * 2)) & 3) << (incoming * 2);
  }
  return result;
}
function encodeBlockState(state: BlockCommentState): number {
  return state === "html" ? 2 : state ? 1 : 0;
}
function decodeBlockState(state: number): BlockCommentState {
  return state === 2 ? "html" : state === 1;
}

export class SyntaxBlockContext {
  private readonly summaries: WeakMap<Text, number>;
  constructor(private readonly lang: EditorLanguage) {
    let summaries = syntaxBlockSummaries.get(lang);
    if (!summaries) syntaxBlockSummaries.set(lang, (summaries = new WeakMap()));
    // Hidden file tabs keep the same immutable Text, so returning can reuse
    // lexical summaries even though the previous EditorView was destroyed.
    this.summaries = summaries;
  }

  before(doc: Text, lineNumber: number): BlockCommentState {
    if (["plain", "python", "yaml", "shell"].includes(this.lang)) return false;
    const summary = this.prefix(doc, lineNumber - 1);
    return this.lang === "html" ? decodeBlockState(summary & 3) : !!(summary & 1);
  }

  private identityState() {
    return this.lang === "html" ? HTML_IDENTITY_BLOCK_STATE : IDENTITY_BLOCK_STATE;
  }

  private compose(first: number, next: number) {
    return this.lang === "html" ? composeHtmlBlockStates(first, next) : composeBlockStates(first, next);
  }

  private lineTransition(line: string): number {
    const identity = this.identityState();
    // Keep the lightweight tokenizer's existing oversized-line behavior.
    if (!line || line.length > MAX_LINE_LEN) return identity;
    if (this.lang === "markdown") {
      const trimmed = line.trimStart();
      return trimmed.startsWith("```") || trimmed.startsWith("~~~") ? 1 : identity;
    }
    if (!line.includes("/*") && !line.includes("*/") &&
      !(this.lang === "html" && (line.includes("<!--") || line.includes("-->"))))
      return identity;
    if (this.lang === "html") {
      return encodeBlockState(tokenizeLine(line, this.lang, false).inBlockComment) |
        (encodeBlockState(tokenizeLine(line, this.lang, true).inBlockComment) << 2) |
        (encodeBlockState(tokenizeLine(line, this.lang, "html").inBlockComment) << 4);
    }
    return Number(tokenizeLine(line, this.lang, false).inBlockComment) |
      (Number(tokenizeLine(line, this.lang, true).inBlockComment) << 1);
  }

  private prefix(doc: Text, count: number): number {
    const identity = this.identityState();
    if (count <= 0) return identity;
    const cached = count === doc.lines ? this.summaries.get(doc) : undefined;
    if (cached !== undefined) return cached;
    let state = identity;
    if (doc.children) {
      let remaining = count;
      for (const child of doc.children) {
        state = this.compose(state, this.prefix(child, Math.min(remaining, child.lines)));
        remaining -= child.lines;
        if (remaining <= 0) break;
      }
    } else {
      let remaining = count;
      for (const line of doc.iterLines()) {
        state = this.compose(state, this.lineTransition(line));
        if (--remaining <= 0) break;
      }
    }
    if (count === doc.lines) this.summaries.set(doc, state);
    return state;
  }
}

type HighlightedLine = { from: number; syntax: ReturnType<typeof tokenizeLine> };

export class ViewportSyntax {
  private readonly context: SyntaxBlockContext;
  private document?: Text;
  private lines = new Map<number, HighlightedLine>();

  constructor(private readonly lang: EditorLanguage) {
    this.context = new SyntaxBlockContext(lang);
  }

  decorations(doc: Text, visible: EditorView["visibleRanges"]): DecorationSet {
    if (this.lang === "plain") return Decoration.none;
    // Positions and incoming block state stay valid within the same immutable document.
    const previous = this.document === doc ? this.lines : undefined;
    const current = new Map<number, HighlightedLine>();
    const builder = new RangeSetBuilder<Decoration>();
    let lastLine = 0;
    for (const { from, to } of visible) {
      // A replacement can split one source line into two visible ranges.
      const first = Math.max(lastLine + 1, doc.lineAt(from).number);
      const last = doc.lineAt(to).number;
      if (first > last) continue;
      let inBlock = this.context.before(doc, first);
      for (let number = first; number <= last; number++) {
        let row = previous?.get(number);
        if (!row) {
          const line = doc.line(number);
          row = { from: line.from, syntax: tokenizeLine(line.text, this.lang, inBlock) };
        }
        current.set(number, row);
        inBlock = row.syntax.inBlockComment;
        for (const token of row.syntax.tokens) {
          if (token.to > token.from)
            builder.add(row.from + token.from, row.from + token.to, TOKEN_DECO[token.kind]);
        }
      }
      lastLine = last;
    }
    this.document = doc;
    this.lines = current;
    return builder.finish();
  }
}

function buildContextDecorations(
  view: EditorView,
  opts: { paragraph: boolean; wordMatch: boolean; brackets: boolean },
  paragraphLines: ParagraphBlankLines,
  syntax: DecorationSet,
) {
  const nestedWords: Range<Decoration>[] = [];
  const doc = view.state.doc;
  const items: { from: number; to: number; deco: Decoration }[] = [];

  if (opts.paragraph) {
    const headLine = doc.lineAt(view.state.selection.main.head).number;
    const para = findActiveParagraphLines(doc, headLine, (line) => paragraphLines.isBlank(line));
    if (para) {
      for (let ln = para.fromLine; ln <= para.toLine; ln++) {
        const line = doc.line(ln);
        items.push({ from: line.from, to: line.from, deco: PARAGRAPH_LINE });
      }
    }
  }

  if (opts.brackets) {
    const pair = findMatchingBracket(doc, view.state.selection.main.head);
    if (pair) {
      items.push({ from: pair[0], to: pair[0] + 1, deco: BRACKET_MATCH });
      items.push({ from: pair[1], to: pair[1] + 1, deco: BRACKET_MATCH });
    }
  }

  if (opts.wordMatch) {
    for (const hit of findWordMatchesInVisibleRanges(view)) {
      // Keep the word inside a single colored token. Matches crossing token
      // boundaries still wrap the entire phrase in one highlight.
      let insideToken = false;
      syntax.between(hit.from, hit.to, (from, to) => {
        if (from <= hit.from && hit.to <= to) insideToken = true;
      });
      if (insideToken) nestedWords.push(WORD_MATCH.range(hit.from, hit.to));
      else items.push({ from: hit.from, to: hit.to, deco: WORD_MATCH });
    }
  }

  items.sort((a, b) => a.from - b.from || a.to - b.to);
  const builder = new RangeSetBuilder<Decoration>();
  for (const item of items) {
    builder.add(item.from, item.to, item.deco);
  }
  return { outer: builder.finish(), nestedWords: Decoration.set(nestedWords, true) };
}

const highlightTheme = EditorView.theme({
  ".cm-tok-comment": { color: "var(--cm-tok-comment)", fontStyle: "italic" },
  ".cm-tok-string": { color: "var(--cm-tok-string)" },
  ".cm-tok-keyword": { color: "var(--cm-tok-keyword)", fontWeight: "500" },
  ".cm-tok-type": { color: "var(--cm-tok-type)" },
  ".cm-tok-number": { color: "var(--cm-tok-number)" },
  ".cm-tok-function": { color: "var(--cm-tok-function)" },
  ".cm-tok-property": { color: "var(--cm-tok-property)" },
  ".cm-tok-operator": { color: "var(--cm-tok-operator)" },
  ".cm-tok-tag": { color: "var(--cm-tok-tag)", fontWeight: "500" },
  ".cm-tok-attr": { color: "var(--cm-tok-attr)" },
  ".cm-tok-heading": { color: "var(--cm-tok-heading)", fontWeight: "600" },
  ".cm-tok-quote": { color: "var(--cm-tok-quote)", fontStyle: "italic" },
  ".cm-activeLine": { backgroundColor: "rgb(var(--cm-active-line))" },
  ".cm-activeLineGutter": {
    backgroundColor: "rgb(var(--cm-active-line))",
    color: "var(--color-foreground)",
  },
  ".cm-active-paragraph": {
    backgroundColor: "rgb(var(--cm-active-paragraph))",
    boxShadow: "inset 2px 0 0 rgb(var(--cm-active-paragraph-border))",
  },
  ".cm-word-match": {
    backgroundColor: "rgb(var(--cm-word-match))",
    borderRadius: "2px",
    boxShadow: "inset 0 0 0 1px rgb(var(--cm-word-match-border))",
  },
  ".cm-bracket-match": {
    backgroundColor: "rgb(var(--cm-bracket-match))",
    borderRadius: "2px",
    fontWeight: "600",
  },
});

export function lightweightEditorHighlights(opts?: {
  filePath?: string | null;
  activeLine?: boolean;
  paragraph?: boolean;
  wordMatch?: boolean;
  brackets?: boolean;
}): Extension[] {
  const lang = detectLanguage(opts?.filePath);
  const activeLine = opts?.activeLine !== false;
  const paragraph = opts?.paragraph !== false;
  const wordMatch = opts?.wordMatch !== false;
  const brackets = opts?.brackets !== false;

  const syntaxPlugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      private readonly syntax = new ViewportSyntax(lang);
      constructor(view: EditorView) {
        this.decorations = this.syntax.decorations(view.state.doc, view.visibleRanges);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = this.syntax.decorations(update.state.doc, update.view.visibleRanges);
        }
      }
    },
    { decorations: (v) => v.decorations },
  );

  const contextPlugin = ViewPlugin.fromClass(
    class {
      private paragraphLines = new ParagraphBlankLines();
      marks: ReturnType<typeof buildContextDecorations>;
      constructor(view: EditorView) {
        this.paragraphLines.update(view.state.doc);
        this.marks = this.build(view);
      }
      private build(view: EditorView) {
        return buildContextDecorations(
          view, { paragraph, wordMatch, brackets }, this.paragraphLines,
          view.plugin(syntaxPlugin)?.decorations ?? Decoration.none,
        );
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.selectionSet || update.viewportChanged) {
          this.paragraphLines.update(update.state.doc, update.changes);
          this.marks = this.build(update.view);
        }
      }
    },
    { decorations: (plugin) => plugin.marks.outer },
  );

  // CodeMirror nests higher-precedence marks inside lower-precedence marks.
  const nestedWords = EditorView.decorations.of(
    (view) => view.plugin(contextPlugin)?.marks.nestedWords ?? Decoration.none,
  );
  const extensions: Extension[] = [highlightTheme, nestedWords, syntaxPlugin, contextPlugin];
  if (activeLine) {
    extensions.push(highlightActiveLine(), highlightActiveLineGutter());
  }
  return extensions;
}
