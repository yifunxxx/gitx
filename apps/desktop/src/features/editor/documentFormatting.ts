import type { Options, Plugin } from "prettier";

type Parser =
  | "babel"
  | "typescript"
  | "jsonc"
  | "css"
  | "scss"
  | "less"
  | "html"
  | "vue"
  | "markdown"
  | "mdx"
  | "yaml";

const parsers: Record<string, Parser | "json"> = {
  js: "babel",
  jsx: "babel",
  mjs: "babel",
  cjs: "babel",
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  json: "json",
  jsonc: "jsonc",
  css: "css",
  scss: "scss",
  less: "less",
  html: "html",
  htm: "html",
  vue: "vue",
  md: "markdown",
  markdown: "markdown",
  mdx: "mdx",
  yaml: "yaml",
  yml: "yaml",
};

async function pluginsFor(parser: Parser): Promise<Plugin[]> {
  switch (parser) {
    case "babel":
    case "jsonc":
      return Promise.all([import("prettier/plugins/babel"), import("prettier/plugins/estree")]);
    case "typescript":
      return Promise.all([
        import("prettier/plugins/typescript"),
        import("prettier/plugins/estree"),
      ]);
    case "css":
    case "scss":
    case "less":
      return [await import("prettier/plugins/postcss")];
    case "html":
    case "vue":
      return Promise.all([
        import("prettier/plugins/html"),
        import("prettier/plugins/babel"),
        import("prettier/plugins/typescript"),
        import("prettier/plugins/estree"),
        import("prettier/plugins/postcss"),
      ]);
    case "markdown":
    case "mdx":
      return [await import("prettier/plugins/markdown")];
    case "yaml":
      return [await import("prettier/plugins/yaml")];
  }
}

/** Strict JSON is only validated, never converted back from JavaScript values.
 * Printing the original tokens preserves large numbers, duplicate keys and
 * escaped string contents exactly, including values JSON.parse cannot represent.
 */
function formatJson(text: string): string {
  JSON.parse(text);
  const tokens = text.match(/"(?:\\[\s\S]|[^"\\])*"|[{}[\],:]|[^\s{}[\],:]+/g)!;
  const output: string[] = [];
  let depth = 0;
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token === "{" || token === "[") {
      output.push(token);
      depth++;
      if (tokens[index + 1] !== (token === "{" ? "}" : "]")) output.push("\n", "  ".repeat(depth));
    } else if (token === "}" || token === "]") {
      depth--;
      if (tokens[index - 1] !== (token === "}" ? "{" : "[")) output.push("\n", "  ".repeat(depth));
      output.push(token);
    } else if (token === ",") {
      output.push(",\n", "  ".repeat(depth));
    } else if (token === ":") {
      output.push(": ");
    } else {
      output.push(token);
    }
  }
  return output.join("");
}

/** Returns null when no formatter is known, so the editor may reindent using
 * its language's indentation service. Syntax errors are deliberately propagated.
 * This function only returns text; applying it and checking the document identity
 * belong to the editor, which can keep the operation in a single undo step.
 */
export async function formatDocumentText(text: string, path: string): Promise<string | null> {
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const source = text.slice(bom.length);
  const name = path.replace(/\\/g, "/").split("/").at(-1)!.toLowerCase();
  const extension = /\.([^.]+)$/.exec(name)?.[1] ?? "";
  let parser: Parser | "json" | undefined = parsers[extension];
  if (!parser) {
    // JSON stored in a text file is common. Do not reinterpret arbitrary code,
    // primitive text or malformed object-like text as a JSON document.
    if (!/^[\t\r\n ]*[[{]/.test(source)) return null;
    try {
      JSON.parse(source);
      parser = "json";
    } catch {
      return null;
    }
  }
  const ending = /\r\n|\r|\n/.exec(source)?.[0] ?? "\n";
  const trailingNewline = /(?:\r\n|\r|\n)$/.test(source);
  let formatted: string;
  if (parser === "json") {
    formatted = formatJson(source);
  } else {
    const [{ format }, plugins] = await Promise.all([
      import("prettier/standalone"),
      pluginsFor(parser),
    ]);
    const options: Options = {
      parser,
      plugins,
      tabWidth: 2,
      useTabs: false,
      endOfLine: "lf",
      // Fenced examples are separate documents. Avoid guessing their parsers.
      embeddedLanguageFormatting: parser === "markdown" || parser === "mdx" ? "off" : "auto",
    };
    formatted = await format(source, options);
    formatted = formatted.replace(/\n$/, "");
  }
  formatted = formatted.replace(/\r\n|\r|\n/g, ending);
  return bom + formatted + (trailingNewline ? ending : "");
}
