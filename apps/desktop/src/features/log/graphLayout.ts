import type { GraphRow } from "@/lib/backend";

type Commit = { sha: string; shortSha: string; parents: string[]; refs: string[] };
type CommitInput = {
  readonly sha: string;
  readonly shortSha: string;
  readonly parents: readonly string[];
  readonly refs: readonly string[];
};
type Lane = { sha: string; color: number; label: string };

export type RenderGraphRow = {
  graph: GraphRow;
  incoming: boolean;
  edgeColors: number[];
  laneLabels: Record<number, string>;
  nodeLabel: string;
  hiddenParents: string[];
};

export type GraphLayoutResult = {
  rows: RenderGraphRow[];
  maxLane: number;
  colPx: number;
};

export type GraphLayoutOptions = { filtered?: boolean; firstParent?: boolean };

export type ParentTrace = {
  sourceRow: number;
  lastRow: number;
  endByLane: ReadonlyMap<number, number>;
};

/** Pending parents keep their lane until they are drawn. Match the published
 * outgoing edges to their parents in layout order, without walking the gap. */
export function traceParents(
  cursor: GraphLayoutCursor,
  sourceRow: number,
  positions: ReadonlyMap<string, { rowIndex: number }>,
): ParentTrace | undefined {
  const row = cursor.rows[sourceRow]!;
  const hidden = new Set(row.hiddenParents);
  const parents = [...new Set(cursor.inputs[sourceRow]!.parents)].filter((sha) => !hidden.has(sha));
  const endByLane = new Map<number, number>();
  let lastRow = sourceRow;
  let index = 0;
  for (const edge of row.graph.edges) {
    if (edge.fromLane !== row.graph.lane) continue;
    const parent = parents[index++];
    if (!parent) continue;
    const end = positions.get(parent)?.rowIndex ?? Infinity;
    endByLane.set(edge.toLane, end);
    lastRow = Math.max(lastRow, end);
  }
  return endByLane.size ? { sourceRow, lastRow, endByLane } : undefined;
}

/** Opaque cursor so `loadMore` can validate inputs without relaying out prior rows. */
export type GraphLayoutCursor = {
  optionsKey: string;
  length: number;
  headSha: string | null;
  tailSha: string | null;
  inputs: readonly CommitInput[];
  rows: RenderGraphRow[];
  maxLane: number;
  lanes: Array<Lane | undefined>;
  nextColor: number;
};

function optionsKey(options: GraphLayoutOptions) {
  return `${options.filtered ? 1 : 0}:${options.firstParent ? 1 : 0}`;
}

function colPxFor(maxLane: number) {
  return Math.max(48, (maxLane + 1) * 14 + 12);
}

function cloneLanes(lanes: Array<Lane | undefined>): Array<Lane | undefined> {
  return lanes.map((lane) => (lane ? { ...lane } : undefined));
}

function layoutRange(
  commits: readonly Commit[],
  from: number,
  options: GraphLayoutOptions,
  lanes: Array<Lane | undefined>,
  nextColorStart: number,
  maxLaneStart: number,
  visible: Set<string>,
): { rows: RenderGraphRow[]; maxLane: number; nextColor: number; lanes: Array<Lane | undefined> } {
  const rows: RenderGraphRow[] = [];
  let nextColor = nextColorStart;
  let maxLane = maxLaneStart;
  const color = () => nextColor++ % 12;
  const freeLane = () => {
    const index = lanes.findIndex((lane) => !lane);
    return index < 0 ? lanes.length : index;
  };

  for (let i = from; i < commits.length; i++) {
    const commit = commits[i]!;
    const reserved = lanes.findIndex((lane) => lane?.sha === commit.sha);
    const lane = reserved < 0 ? freeLane() : reserved;
    const refs = commit.refs.map((ref) =>
      ref.replace(/^(HEAD -> |tag: |refs\/heads\/|refs\/remotes\/|refs\/tags\/)/, ""),
    );
    const node = lanes[lane] ?? {
      sha: commit.sha,
      color: color(),
      label: refs.join(", ") || commit.shortSha,
    };
    const row: RenderGraphRow = {
      graph: { lane, color: node.color, edges: [] },
      incoming: reserved >= 0,
      edgeColors: [],
      laneLabels: {},
      nodeLabel: refs.join(", ") || commit.shortSha,
      hiddenParents: [],
    };
    lanes.forEach((entry, index) => {
      if (!entry) return;
      row.laneLabels[index] = entry.label;
      if (index !== lane) {
        row.graph.edges.push({ fromLane: index, toLane: index });
        row.edgeColors.push(entry.color);
      }
    });
    row.laneLabels[lane] = refs.join(", ") || node.label;
    lanes[lane] = undefined;

    const parents = options.firstParent ? commit.parents.slice(0, 1) : commit.parents;
    const uniqueParents = parents.length <= 1 ? parents : [...new Set(parents)];
    uniqueParents.forEach((parent, index) => {
      // Message/author/path filters can omit every immediate parent. Do not
      // keep an unresolved lane through every later match: that creates a
      // growing wall of lines which falsely looks like parallel branches.
      // A short dotted endpoint denotes a parent outside the visible results.
      if (options.filtered && !visible.has(parent)) {
        row.hiddenParents.push(parent);
        return;
      }
      const existing = lanes.findIndex((entry) => entry?.sha === parent);
      const target = existing >= 0 ? existing : index === 0 ? lane : freeLane();
      const parentLane = lanes[target] ?? {
        sha: parent,
        color: index === 0 ? node.color : color(),
        label: index === 0 ? row.laneLabels[lane]! : parent.slice(0, 7),
      };
      lanes[target] = parentLane;
      row.graph.edges.push({ fromLane: lane, toLane: target });
      row.edgeColors.push(parentLane.color);
      // A later parent can take over the node's lane below this row.
      // The node and its incoming stroke keep their separate nodeLabel.
      row.laneLabels[target] = parentLane.label;
      maxLane = Math.max(maxLane, target);
    });
    maxLane = Math.max(maxLane, lane);
    while (lanes.length && !lanes.at(-1)) lanes.pop();
    rows.push(row);
  }
  return { rows, maxLane, nextColor, lanes };
}

function canResume(commits: readonly Commit[], cursor: GraphLayoutCursor, key: string) {
  if (cursor.optionsKey !== key) return false;
  if (cursor.length > commits.length) return false;
  if ((commits[0]?.sha ?? null) !== cursor.headSha) return false;
  if ((commits[cursor.length - 1]?.sha ?? null) !== cursor.tailSha) return false;
  // Matching endpoints do not prove a matching prefix: a topological/date
  // reorder can keep both endpoints, and refs/parent arrays may change in place.
  // Compare only graph-driving values against owned snapshots. This validates
  // a refreshed page without rebuilding its lane/edge objects when unchanged.
  for (let i = 0; i < cursor.length; i++) {
    const next = commits[i]!;
    const prior = cursor.inputs[i]!;
    if (
      next.sha !== prior.sha ||
      next.shortSha !== prior.shortSha ||
      !sameStrings(next.parents, prior.parents) ||
      !sameStrings(next.refs, prior.refs)
    )
      return false;
  }
  return true;
}

function sameStrings(next: readonly string[], prior: readonly string[]) {
  if (next.length !== prior.length) return false;
  for (let i = 0; i < next.length; i++) {
    if (next[i] !== prior[i]) return false;
  }
  return true;
}

function snapshotInputs(commits: readonly Commit[], from = 0): CommitInput[] {
  const inputs: CommitInput[] = [];
  for (let i = from; i < commits.length; i++) {
    const commit = commits[i]!;
    inputs.push({
      sha: commit.sha,
      shortSha: commit.shortSha,
      parents: [...commit.parents],
      refs: [...commit.refs],
    });
  }
  return inputs;
}

/** Layout the loaded history as one sequence, including page boundaries.
 * A pending parent has exactly one lane. Reserve parents immediately so an
 * octopus merge cannot assign several parents to the same empty lane.
 */
const emptyVisible = new Set<string>();

export function layoutCommitGraph(
  commits: readonly Commit[],
  options: GraphLayoutOptions = {},
): GraphLayoutResult {
  const visible = options.filtered ? new Set(commits.map((commit) => commit.sha)) : emptyVisible;
  const { rows, maxLane } = layoutRange(commits, 0, options, [], 0, 0, visible);
  return { rows, maxLane, colPx: colPxFor(maxLane) };
}

/**
 * Resume from a prior cursor when commits only grew by appending (loadMore).
 * Falls back to a full layout on filter/reset/prepend/reorder.
 */
export function layoutCommitGraphIncremental(
  commits: readonly Commit[],
  options: GraphLayoutOptions = {},
  previous: GraphLayoutCursor | null = null,
): { layout: GraphLayoutResult; cursor: GraphLayoutCursor } {
  const key = optionsKey(options);

  let prefix = previous && canResume(commits, previous, key) ? previous : null;
  if (prefix && commits.length === prefix.length) {
    return {
      layout: { rows: prefix.rows, maxLane: prefix.maxLane, colPx: colPxFor(prefix.maxLane) },
      cursor: prefix,
    };
  }

  const visible = options.filtered ? new Set(commits.map((commit) => commit.sha)) : emptyVisible;
  // New matches can turn a dotted endpoint into a solid connection across
  // earlier rows. Only reuse the prefix if none of its hidden parents appeared.
  if (
    options.filtered &&
    prefix?.rows.some((row) => row.hiddenParents.some((sha) => visible.has(sha)))
  ) {
    prefix = null;
  }

  const from = prefix?.length ?? 0;
  const page = layoutRange(
    commits,
    from,
    options,
    prefix ? cloneLanes(prefix.lanes) : [],
    prefix?.nextColor ?? 0,
    prefix?.maxLane ?? 0,
    visible,
  );
  const rows = prefix ? prefix.rows.concat(page.rows) : page.rows;
  const inputs = snapshotInputs(commits, from);
  const cursor: GraphLayoutCursor = {
    optionsKey: key,
    length: commits.length,
    headSha: commits[0]?.sha ?? null,
    tailSha: commits.at(-1)?.sha ?? null,
    inputs: prefix ? prefix.inputs.concat(inputs) : inputs,
    rows,
    maxLane: page.maxLane,
    lanes: page.lanes,
    nextColor: page.nextColor,
  };
  return {
    layout: { rows, maxLane: page.maxLane, colPx: colPxFor(page.maxLane) },
    cursor,
  };
}
