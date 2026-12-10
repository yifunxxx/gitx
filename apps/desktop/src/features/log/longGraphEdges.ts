import type { GraphLayoutResult } from "./graphLayout";

export type GraphJump = {
  lane: number;
  color: number;
  direction: "up" | "down";
  targetSha: string;
  targetLabel: string;
  targetSubject: string;
};
export function describeGraphJump(
  jump: GraphJump,
  translate: (key: string, args: { sha: string }) => string,
) {
  const label = translate(jump.direction === "down" ? "log.graphJumpDown" : "log.graphJumpUp", {
    sha: jump.targetLabel,
  });
  const subject = jump.targetSubject;
  return { label, subject, title: subject ? [label, subject].join("\n") : label };
}

export type LongEdgeRow = {
  hiddenLanes: Set<number>;
  jumps: GraphJump[];
};

/** Collapse only uninterrupted spans between two loaded connection points.
 * A new join ends a span even when the eventual parent is much further away:
 * its connecting curve must never run into a hidden portion of the lane.
 * The full layout stays untouched for toggling, pagination and topology checks.
 */
export function collapseLongGraphEdges(
  layout: GraphLayoutResult,
  commits: readonly { sha: string; shortSha: string; subject: string }[],
  threshold = 20,
): Array<LongEdgeRow | undefined> {
  const rows: Array<LongEdgeRow | undefined> = Array(layout.rows.length);
  const starts = new Map<number, { index: number; color: number }>();
  const limit = Math.max(3, threshold);
  function row(index: number) {
    return (rows[index] ??= { hiddenLanes: new Set(), jumps: [] });
  }
  function finish(lane: number, end: number) {
    const start = starts.get(lane);
    starts.delete(lane);
    if (!start || end - start.index <= limit) return;
    const newer = commits[start.index];
    const older = commits[end];
    if (!newer || !older) return;
    for (let index = start.index + 1; index < end; index++) row(index).hiddenLanes.add(lane);
    row(start.index + 1).jumps.push({
      lane,
      color: start.color,
      direction: "down",
      targetSha: older.sha,
      targetLabel: older.shortSha,
      targetSubject: older.subject.trim(),
    });
    row(end - 1).jumps.push({
      lane,
      color: start.color,
      direction: "up",
      targetSha: newer.sha,
      targetLabel: newer.shortSha,
      targetSubject: newer.subject.trim(),
    });
  }
  layout.rows.forEach((current, index) => {
    finish(current.graph.lane, index);
    current.graph.edges.forEach((edge, edgeIndex) => {
      if (edge.fromLane !== current.graph.lane) return;
      finish(edge.toLane, index);
      starts.set(edge.toLane, {
        index,
        color: current.edgeColors[edgeIndex] ?? current.graph.color,
      });
    });
  });
  // Unfinished lanes at a page boundary keep their full strokes. A subsequent
  // page can supply the second endpoint and safely enable the pair of arrows.
  return rows;
}
