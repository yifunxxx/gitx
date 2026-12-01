import { expect, it } from "vitest";
import { formatDocumentText } from "./documentFormatting";

it("expands nested JSON and leaves empty containers compact", async () => {
  expect(await formatDocumentText('{"a":[1,{"b":true}],"c":{},"d":[]}', "data.json")).toBe(
    '{\n  "a": [\n    1,\n    {\n      "b": true\n    }\n  ],\n  "c": {},\n  "d": []\n}',
  );
});

it("preserves numeric spelling, duplicate keys and every string escape", async () => {
  const text =
    '{"x":90071992547409931234567890,"x":1e9999,"n":-0,"f":1.000e+02,"s":"a\\n\\\"{,}\\u4E2D\\/\\\\"}';
  const formatted = await formatDocumentText(text, "data.json");
  expect(formatted).toContain('"x": 90071992547409931234567890');
  expect(formatted).toContain('"x": 1e9999');
  expect(formatted).toContain('"n": -0');
  expect(formatted).toContain('"f": 1.000e+02');
  expect(formatted).toContain('"s": "a\\n\\\"{,}\\u4E2D\\/\\\\"');
  expect(JSON.parse(formatted!)).toEqual(JSON.parse(text));
});

it.each(['{"x":}', '{"x":1,}', '// comment\n{"x":1}', "{x:1}", "", '{"x":NaN}'])(
  "rejects invalid strict JSON: %s",
  async (text) => {
    await expect(formatDocumentText(text, "data.json")).rejects.toThrow();
  },
);

it.each(['"a\\n\\t"', "true", "null", "1e1000", "-0"])(
  "preserves valid primitive JSON %s",
  async (text) => {
    expect(await formatDocumentText(text, "value.json")).toBe(text);
  },
);

it("recognizes JSON objects and arrays without relying on the extension", async () => {
  expect(await formatDocumentText('{"a":1}', "C:\\tmp\\payload.txt")).toBe('{\n  "a": 1\n}');
  expect(await formatDocumentText("[1,2]", "payload")).toBe("[\n  1,\n  2\n]");
});

it.each(["ordinary prose", "42", '"text"', "function f() {}", "{oops}"])(
  "leaves unsupported text for the language indentation service: %s",
  async (text) => {
    expect(await formatDocumentText(text, "notes.txt")).toBeNull();
  },
);

it.each(["\n", "\r\n", "\r"])("preserves BOM and %j line endings", async (ending) => {
  const text = `\uFEFF{${ending}"a":1${ending}}${ending}`;
  expect(await formatDocumentText(text, "data.json")).toBe(
    `\uFEFF{${ending}  "a": 1${ending}}${ending}`,
  );
});

it("uses the first separator when a document has mixed line endings", async () => {
  expect(await formatDocumentText('{\r\n"a":1,\n"b":2\r}', "data.json")).toBe(
    '{\r\n  "a": 1,\r\n  "b": 2\r\n}',
  );
});

it("formats JavaScript in a separately loaded formatter", async () => {
  expect(await formatDocumentText("function f(){return {a:1};}", "a.js")).toBe(
    "function f() {\n  return { a: 1 };\n}",
  );
});

it("formats TypeScript and preserves its trailing CRLF and BOM", async () => {
  expect(await formatDocumentText("\uFEFFconst x:{a:number}={a:1};\r\n", "a.ts")).toBe(
    "\uFEFFconst x: { a: number } = { a: 1 };\r\n",
  );
});

it("keeps JSONC comments", async () => {
  const formatted = await formatDocumentText('{// why\n"a":1,}', "config.jsonc");
  expect(formatted).toContain("// why");
  expect(formatted).toContain('"a": 1');
});

it("preserves JSONC large numbers and duplicate keys", async () => {
  const formatted = await formatDocumentText(
    '{/* why */"x":90071992547409931234567890,"x":1e9999,"s":"\\u4e2d\\/"}',
    "config.jsonc",
  );
  expect(formatted).toContain("/* why */");
  expect(formatted).toContain('"x": 90071992547409931234567890');
  expect(formatted).toContain('"x": 1e9999');
  expect(formatted!.match(/"x":/g)).toHaveLength(2);
  expect(formatted).toContain('"s": "\\u4e2d\\/"');
});

it("formats deeply nested JSON without recursive printer calls", async () => {
  const text = "[".repeat(128) + "90071992547409931234567890" + "]".repeat(128);
  const formatted = await formatDocumentText(text, "deep.json");
  expect(formatted!.replace(/\s/g, "")).toBe(text);
});

it("formats CSS", async () => {
  expect(await formatDocumentText("a{color:red;background:blue}", "a.css")).toBe(
    "a {\n  color: red;\n  background: blue;\n}",
  );
});

it("formats Vue including an embedded TypeScript script", async () => {
  const formatted = await formatDocumentText(
    '<template><div>{{x}}</div></template><script setup lang="ts">const x:number=1</script>',
    "a.vue",
  );
  expect(formatted).toContain("{{ x }}");
  expect(formatted).toContain("const x: number = 1;");
});

it("formats HTML, Markdown and YAML", async () => {
  expect(await formatDocumentText('<div><span class = "x">hello</span></div>', "a.html")).toContain(
    'class="x"',
  );
  expect(await formatDocumentText("# title\n\n-   one\n-   two", "a.md")).toBe(
    "# title\n\n- one\n- two",
  );
  expect(await formatDocumentText("a: [1,2]\nb: {x: 1,y: 2}", "a.yaml")).toContain("a: [1, 2]");
});

it("propagates code syntax errors instead of returning partial output", async () => {
  await expect(formatDocumentText("function f( {", "a.js")).rejects.toThrow();
});
