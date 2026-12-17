import type { RefEntry } from "@/lib/backend";
import { buildRefTree, type RefTreeNode } from "./buildRefTree";

type Section = "local" | "remote" | "tags";
export type LogBranchListRow =
  | { key: "head"; kind: "head"; entry: RefEntry | null }
  | { key: string; kind: "group"; section: Section; count: number; expanded: boolean }
  | { key: string; kind: "remoteGroup"; label: string; count: number; expanded: boolean }
  | { key: "empty:remote"; kind: "emptyRemote" }
  | {
      key: string;
      kind: "folder";
      section: Section;
      label: string;
      title: string;
      depth: number;
      expanded: boolean;
    }
  | { key: string; kind: "ref"; section: Section; entry: RefEntry; label: string; depth: number };

const tagOrder = new Intl.Collator(undefined, { numeric: true });

/** HEAD › Local / Remote › remote / Tags; this model stays virtualized in one scroll range. */
export function logBranchListRows(
  local: RefEntry[],
  remote: RefEntry[],
  tags: RefEntry[],
  groupByDirectory: boolean,
  showTags: boolean,
  collapsedGroups: ReadonlySet<string> = new Set(),
  searchActive = false,
): LogBranchListRow[] {
  const rows: LogBranchListRow[] = [];
  const isExpanded = (key: string) => !collapsedGroups.has(key);
  const localByName = new Map(local.map((entry) => [entry.name, entry]));
  const appendTree = (
    nodes: RefTreeNode[],
    entries: ReadonlyMap<string, RefEntry>,
    section: Section,
    scope: string,
    depth = 0,
  ) => {
    const ordered = [...nodes].sort((a, b) => {
      const rank = (node: RefTreeNode) => {
        if (node.kind === "folder") return 2;
        const entry = entries.get(node.refName ?? node.id);
        return entry?.isHead ? 0 : entry?.isFavorite ? 1 : 3;
      };
      return rank(a) - rank(b) || a.label.localeCompare(b.label);
    });
    for (const node of ordered) {
      if (node.kind === "folder") {
        const key = `folder:${scope}:${node.id}`;
        const expanded = isExpanded(key);
        rows.push({
          key,
          kind: "folder",
          section,
          label: node.label,
          title: node.id,
          depth,
          expanded,
        });
        if (expanded) appendTree(node.children ?? [], entries, section, scope, depth + 1);
        continue;
      }
      const entry = entries.get(node.refName ?? node.id);
      if (entry)
        rows.push({
          key: `${section}:${entry.fullName}`,
          kind: "ref",
          section,
          entry,
          label: node.label,
          depth,
        });
    }
  };
  const appendSection = (section: Section, count: number) => {
    const key = `section:${section}`;
    const expanded = isExpanded(key);
    rows.push({ key, kind: "group", section, count, expanded });
    return expanded;
  };

  if (!searchActive)
    rows.push({ key: "head", kind: "head", entry: local.find((entry) => entry.isHead) ?? null });

  if (local.length && appendSection("local", local.length)) {
    appendTree(
      buildRefTree(
        local.map((entry) => entry.name),
        groupByDirectory,
      ),
      localByName,
      "local",
      "local",
    );
  }

  const byRemote = new Map<string, RefEntry[]>();
  for (const entry of remote) {
    if (entry.name.endsWith("/HEAD")) continue;
    const slash = entry.name.indexOf("/");
    if (slash < 1 || slash === entry.name.length - 1) continue;
    const name = entry.name.slice(0, slash);
    const entries = byRemote.get(name);
    if (entries) entries.push(entry);
    else byRemote.set(name, [entry]);
  }
  const remoteEntries = [...byRemote.entries()].sort(([a], [b]) => a.localeCompare(b));
  const remoteCount = remoteEntries.reduce((total, [, entries]) => total + entries.length, 0);
  if (remoteCount && appendSection("remote", remoteCount)) {
    if (groupByDirectory) {
      for (const [name, entries] of remoteEntries) {
        const key = `remote:${name}`;
        const expanded = isExpanded(key);
        rows.push({ key, kind: "remoteGroup", label: name, count: entries.length, expanded });
        if (!expanded) continue;
        const byShortName = new Map(
          entries.map((entry) => [entry.name.slice(name.length + 1), entry]),
        );
        appendTree(buildRefTree([...byShortName.keys()], true), byShortName, "remote", key, 1);
      }
    } else {
      const remoteByName = new Map(remote.map((entry) => [entry.name, entry]));
      const visibleRemote = remote.filter((entry) => !entry.name.endsWith("/HEAD"));
      appendTree(
        buildRefTree(
          visibleRemote.map((entry) => entry.name),
          false,
        ),
        remoteByName,
        "remote",
        "remote",
      );
    }
  } else if (!remoteCount && appendSection("remote", 0)) {
    rows.push({ key: "empty:remote", kind: "emptyRemote" });
  }

  const sortedTags = showTags ? [...tags].sort((a, b) => tagOrder.compare(b.name, a.name)) : [];
  if (sortedTags.length && appendSection("tags", sortedTags.length)) {
    for (const entry of sortedTags) {
      rows.push({
        key: `tags:${entry.fullName}`,
        kind: "ref",
        section: "tags",
        entry,
        label: entry.name,
        depth: 0,
      });
    }
  }
  return rows;
}
