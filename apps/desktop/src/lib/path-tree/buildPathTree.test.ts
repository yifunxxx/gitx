import { describe, expect, it } from "vitest";
import { buildPathTree, flattenPathTree } from "./buildPathTree";

describe("buildPathTree", () => {
  it.each([true, false])(
    "keeps every literal folder independent with defaultExpanded=%s",
    (defaultExpanded) => {
      const folders = ["a", "!a", "!!a", "!!!a", "parent/a", "parent/!a"];
      const files = folders.map((path) => ({ path: `${path}/file.txt` }));
      const tree = buildPathTree(files);
      // Exercise all independent open/closed combinations, including explicit
      // true under a collapsed default and an open parent for nested paths.
      for (let mask = 0; mask < 1 << folders.length; mask++) {
        const state = new Map<string, boolean>([["parent", true]]);
        folders.forEach((path, i) => state.set(path, !!(mask & (1 << i))));
        const before = [...state];
        const rows = flattenPathTree(tree, state, defaultExpanded);
        expect(
          rows
            .filter((r) => r.node.file)
            .map((r) => r.node.file!.path)
            .sort(),
        ).toEqual(
          files
            .filter((_f, i) => mask & (1 << i))
            .map((f) => f.path)
            .sort(),
        );
        expect([...state]).toEqual(before);
      }
    },
  );

  it("applies defaults only to folders without an explicit override", () => {
    const tree = buildPathTree([{ path: "a/x.txt" }, { path: "!a/y.txt" }, { path: "b/z.txt" }]);
    const state = new Map<string, boolean>([
      ["a", false],
      ["!a", true],
    ]);
    expect(
      flattenPathTree(tree, state, false)
        .filter((r) => r.node.file)
        .map((r) => r.node.file!.path),
    ).toEqual(["!a/y.txt"]);
    expect(
      flattenPathTree(tree, state, true)
        .filter((r) => r.node.file)
        .map((r) => r.node.file!.path)
        .sort(),
    ).toEqual(["!a/y.txt", "b/z.txt"]);
  });

  it("nests files under folders", () => {
    const tree = buildPathTree([
      { path: "src/main/java/A.java" },
      { path: "src/main/java/B.java" },
      { path: "README.md" },
    ]);
    expect(tree.map((n) => n.name)).toEqual(["src", "README.md"]);
    expect(tree[0]!.kind).toBe("folder");
    const main = tree[0]!.children![0]!;
    expect(main.name).toBe("main");
    const java = main.children![0]!;
    expect(java.children!.map((c) => c.name)).toEqual(["A.java", "B.java"]);
  });

  it("treats trailing-slash paths as directory leaves", () => {
    const tree = buildPathTree([{ path: "target/" }, { path: ".idea/" }]);
    expect(tree.every((n) => n.kind === "folder")).toBe(true);
    expect(tree.map((n) => n.name).sort()).toEqual([".idea", "target"]);
    expect(tree.every((n) => n.file != null && !n.children?.length)).toBe(true);
  });

  it("flattens with collapse", () => {
    const tree = buildPathTree([{ path: "a/b/c.ts" }]);
    const all = flattenPathTree(tree, new Map(), true);
    expect(all.map((r) => r.node.name)).toEqual(["a", "b", "c.ts"]);
    const collapsed = flattenPathTree(tree, new Map([["a", false]]), true);
    expect(collapsed.map((r) => r.node.name)).toEqual(["a"]);
  });

  it("preserves original paths and metadata while sorting directories before files", () => {
    const windowsFile = Object.freeze({
      path: "src\\Nested\\renamed.ts",
      origPath: "old.ts",
      status: "R",
    });
    const folder = Object.freeze({ path: "src/Nested/", directoryLeaf: true, status: "?" });
    const tree = buildPathTree([
      { path: "a.txt", status: "M" },
      windowsFile,
      folder,
      { path: "src/Nested/first.ts", status: "M" },
      { path: "target\\", status: "?" },
      { path: "/src//empty/", status: "?" },
    ]);
    expect(tree.map((node) => node.name)).toEqual(["src", "target", "a.txt"]);
    expect(tree[1]!.file).toEqual({ path: "target\\", status: "?", directoryLeaf: true });
    const src = tree[0]!;
    expect(src.children!.map((node) => node.name)).toEqual(["empty", "Nested"]);
    const nested = src.children![1]!;
    expect(nested.id).toBe("src/Nested");
    expect(nested.file).toEqual(folder);
    expect(nested.children!.map((node) => node.name)).toEqual(["first.ts", "renamed.ts"]);
    expect(nested.children![1]!.id).toBe(windowsFile.path);
    expect(nested.children![1]!.file).toEqual({ ...windowsFile, directoryLeaf: false });
    expect(nested.children![1]!.depth).toBe(2);
  });

  it("keeps distinct Unicode names and the established collation tie order", () => {
    const composed = "é";
    const decomposed = "e\u0301";
    const tree = buildPathTree([
      { path: composed },
      { path: decomposed },
      { path: `dir/${composed}` },
      { path: `dir/${decomposed}` },
    ]);
    expect(tree.map((node) => node.name)).toEqual(["dir", composed, decomposed]);
    expect(tree[0]!.children!.map((node) => node.name)).toEqual([decomposed, composed]);
  });

  it("handles deep paths iteratively and keeps the final metadata for duplicate leaves", () => {
    const path = `${Array.from({ length: 4000 }, () => "d").join("/")}/file.txt`;
    const tree = buildPathTree([
      { path, origPath: "first" },
      { path, origPath: "final" },
    ]);
    const flat = flattenPathTree(tree, new Map());
    expect(flat).toHaveLength(4001);
    expect(flat.at(-1)!.node).toMatchObject({ id: path, depth: 4000, file: { origPath: "final" } });
    expect(flattenPathTree(tree, new Map([["d", false]]))).toHaveLength(1);
  });

  it.each([false, true])(
    "keeps file/directory replacements in either input order (reverse=%s)",
    (reverse) => {
      const files = [
        { path: "src/replacement", status: "D", origPath: null },
        { path: "src/replacement/new.txt", status: "A", origPath: "moved.txt" },
        { path: "src/replacement/deep/file.txt", status: "A", origPath: null },
      ];
      const tree = buildPathTree(reverse ? files.slice().reverse() : files);
      const flat = flattenPathTree(tree, new Map());
      expect(flat.flatMap(({ node }) => (node.file ? [node.file.path] : [])).sort()).toEqual(
        files.map((file) => file.path).sort(),
      );
      const siblings = tree[0]!.children!;
      expect(siblings.map((node) => [node.name, node.kind])).toEqual([
        ["replacement", "folder"],
        ["replacement", "file"],
      ]);
      expect(siblings[1]!.file).toMatchObject(files[0]!);
      expect(siblings[1]!.depth).toBe(1);
      expect(
        flattenPathTree(tree, new Map([["src/replacement", false]]))
          .map(({ node }) => node.file?.path)
          .filter(Boolean),
      ).toEqual(["src/replacement"]);
    },
  );

  it.each([false, true])(
    "retains a real directory leaf beside a deleted file (reverse=%s)",
    (reverse) => {
      const files = [
        { path: "replacement", status: "D" },
        { path: "replacement/", status: "?" },
      ];
      for (const withChild of [false, true]) {
        const candidates = withChild
          ? [...files, { path: "replacement/child.txt", status: "A" }]
          : files;
        const tree = buildPathTree(reverse ? candidates.slice().reverse() : candidates);
        const flat = flattenPathTree(tree, new Map());
        expect(flat.flatMap(({ node }) => (node.file ? [node.file.path] : [])).sort()).toEqual(
          candidates.map((file) => file.path).sort(),
        );
        expect(tree.map((node) => node.kind)).toEqual(["folder", "file"]);
        expect(tree[0]!.file).toMatchObject(files[1]!);
        expect(tree[1]!.file).toMatchObject(files[0]!);
      }
    },
  );
});

it("compacts only folder-only chains and preserves explicit entries and replacements", () => {
  const tree = buildPathTree([
    { path: "src/main/nested/file.ts" },
    { path: "src/main/nested/replace" },
    { path: "src/main/nested/replace/child.txt" },
    { path: "vendor/deps/", directoryLeaf: true },
    { path: "vendor/deps/bin/exe" },
  ], true);
  expect(flattenPathTree(tree, new Map()).map(({ node }) => [node.name, node.depth, node.file?.path])).toEqual([
    ["src/main/nested", 0, undefined],
    ["replace", 1, undefined],
    ["child.txt", 2, "src/main/nested/replace/child.txt"],
    ["file.ts", 1, "src/main/nested/file.ts"],
    ["replace", 1, "src/main/nested/replace"],
    ["vendor/deps", 0, "vendor/deps/"],
    ["bin", 1, undefined],
    ["exe", 2, "vendor/deps/bin/exe"],
  ]);
});
