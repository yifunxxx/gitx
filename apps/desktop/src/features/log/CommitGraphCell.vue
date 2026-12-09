<script setup lang="ts">
import { computed } from "vue";
import type { GraphRow } from "@/lib/backend";
import { useI18n } from "vue-i18n";
import type { GraphJump, LongEdgeRow } from "./longGraphEdges";
const { t } = useI18n();

const props = defineProps<{
  graph: GraphRow;
  /** Color index per edge, parallel to `graph.edges`. */
  edgeColors: number[];
  maxLane: number;
  /** Draw spine from row top into the node (parent of a newer commit). */
  incoming?: boolean;
  rowHeight?: number;
  laneWidth?: number;
  /** Human labels for each lane (branch / tag / short sha). */
  laneLabels?: Record<number, string>;
  /** Label for this commit's node (refs on the commit). */
  nodeLabel?: string;
  hiddenParents?: string[];
  /** Visible horizontal interval in this SVG's original coordinate space. */
  viewportLeft?: number;
  viewportWidth?: number;
  collapsed?: LongEdgeRow;
}>();
const emit = defineEmits<{ jump: [jump: GraphJump] }>();

const H = computed(() => props.rowHeight ?? 22);
const W = computed(() => props.laneWidth ?? 16);
const pad = 6;

const width = computed(() => Math.max(1, props.maxLane + 1) * W.value + pad * 2);
const height = computed(() => H.value);

function cx(lane: number) {
  return pad + lane * W.value + W.value / 2;
}

function cy() {
  return H.value / 2;
}

function laneColor(color: number) {
  return `rgb(var(--graph-lane-${color % 12}))`;
}

function tipForLane(lane: number) {
  return props.laneLabels?.[lane] ?? "";
}

type Seg = { key: number } & (
  | { kind: "through"; lane: number; color: number }
  | { kind: "down"; lane: number; color: number }
  | { kind: "curve"; from: number; to: number; color: number }
);

function tipForSegment(segment: Seg) {
  // A curve joins its destination lane. Passing lines belong to their own
  // branch, not to the commit whose row happens to contain this SVG.
  return tipForLane(segment.kind === "curve" ? segment.to : segment.lane);
}

const segments = computed(() => {
  const segs: Seg[] = [];
  const node = props.graph.lane;
  const seenThrough = new Set<number>();

  props.graph.edges.forEach((e, i) => {
    if (e.fromLane === e.toLane && props.collapsed?.hiddenLanes.has(e.fromLane)) return;
    const color = props.edgeColors[i] ?? props.graph.color;
    if (e.fromLane === e.toLane) {
      if (e.fromLane === node) {
        segs.push({ key: i, kind: "down", lane: e.fromLane, color });
      } else if (!seenThrough.has(e.fromLane)) {
        seenThrough.add(e.fromLane);
        segs.push({ key: i, kind: "through", lane: e.fromLane, color });
      }
    } else {
      segs.push({ key: i, kind: "curve", from: e.fromLane, to: e.toLane, color });
    }
  });
  return segs;
});

const visibleSegments = computed(() => {
  const left = props.viewportLeft;
  const viewportWidth = props.viewportWidth;
  if (
    left === undefined ||
    viewportWidth === undefined ||
    !Number.isFinite(left) ||
    !Number.isFinite(viewportWidth) ||
    viewportWidth <= 0
  )
    return segments.value;
  // Include the 2px stroke, round caps and a conservative antialiasing margin.
  const minimum = left - 2;
  const maximum = left + viewportWidth + 2;
  return segments.value.filter((segment) => {
    const x1 = cx(segment.kind === "curve" ? segment.from : segment.lane);
    const x2 = cx(segment.kind === "curve" ? segment.to : segment.lane);
    // curvePath's control points use only x1 and x2. Its x range is bounded by
    // those endpoints; a curve crossing the viewport must remain even when
    // both endpoints lie outside it. Keep each original key while panning.
    return Math.max(x1, x2) >= minimum && Math.min(x1, x2) <= maximum;
  });
});

const visibleJumps = computed(() =>
  (props.collapsed?.jumps ?? []).filter((jump) => {
    const left = props.viewportLeft;
    const viewportWidth = props.viewportWidth;
    return (
      left === undefined ||
      viewportWidth === undefined ||
      !Number.isFinite(left) ||
      !Number.isFinite(viewportWidth) ||
      viewportWidth <= 0 ||
      (cx(jump.lane) + 6 >= left && cx(jump.lane) - 6 <= left + viewportWidth)
    );
  }),
);
function jumpTitle(jump: GraphJump) {
  return t(jump.direction === "down" ? "log.graphJumpDown" : "log.graphJumpUp", {
    sha: jump.targetLabel,
  });
}
function jumpPath(jump: GraphJump) {
  const x = cx(jump.lane);
  const y = jump.direction === "down" ? cy() - 2 : cy() + 2;
  const tail = jump.direction === "down" ? 0 : height.value;
  const wing = jump.direction === "down" ? y - 4 : y + 4;
  return `M ${x} ${tail} L ${x} ${y} M ${x - 3} ${wing} L ${x} ${y} L ${x + 3} ${wing}`;
}

function curvePath(from: number, to: number) {
  const x1 = cx(from);
  const y1 = cy();
  const x2 = cx(to);
  const y2 = H.value;
  const midY = (y1 + y2) / 2;
  return `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
}

const tip = computed(() => props.nodeLabel || tipForLane(props.graph.lane) || "");
const hiddenParentDescription = computed(() =>
  props.hiddenParents?.length
    ? t("log.hiddenParents", {
        parents: props.hiddenParents.map((sha) => sha.slice(0, 7)).join(", "),
      })
    : "",
);
const graphTitle = computed(() =>
  [tip.value, hiddenParentDescription.value].filter(Boolean).join(" — "),
);
const hiddenParentPath = computed(() => {
  const lane = props.graph.lane;
  // A dashed line over a retained solid parent is invisible. Branch the hint
  // inside the same lane instead; keep the actual parent connection intact.
  const hasStraightParent = props.graph.edges.some(
    (edge) => edge.fromLane === lane && edge.toLane === lane,
  );
  return hasStraightParent
    ? `M ${cx(lane) + 3} ${cy() + 3} L ${cx(lane) + Math.min(7, W.value / 2)} ${height.value - 3}`
    : `M ${cx(lane)} ${cy() + 4} L ${cx(lane)} ${height.value - 3}`;
});
</script>

<template>
  <!-- Ordinary strokes need no duplicate hit paths; jump arrows have their own hit areas. -->
  <svg
    class="block shrink-0 overflow-hidden [contain:strict]"
    :width="width"
    :height="height"
    :viewBox="`0 0 ${width} ${height}`"
    role="img"
    :aria-label="tip || undefined"
    :aria-description="hiddenParentDescription || undefined"
  >
    <title v-if="graphTitle">{{ graphTitle }}</title>
    <g fill="none" stroke-width="2" stroke-linecap="round">
      <path
        v-for="s in visibleSegments"
        :key="s.key"
        :stroke="laneColor(s.color)"
        :d="
          s.kind === 'curve'
            ? curvePath(s.from, s.to)
            : s.kind === 'down'
              ? `M ${cx(s.lane)} ${cy()} L ${cx(s.lane)} ${height}`
              : `M ${cx(s.lane)} 0 L ${cx(s.lane)} ${height}`
        "
      >
        <title v-if="tipForSegment(s)">{{ tipForSegment(s) }}</title>
      </path>
      <path
        v-if="incoming"
        :stroke="laneColor(graph.color)"
        :d="`M ${cx(graph.lane)} 0 L ${cx(graph.lane)} ${cy()}`"
      >
        <title v-if="tip">{{ tip }}</title>
      </path>
      <path
        v-if="hiddenParents?.length"
        :stroke="laneColor(graph.color)"
        stroke-dasharray="2 2"
        stroke-linecap="butt"
        :d="hiddenParentPath"
      >
        <title>{{ hiddenParentDescription }}</title>
      </path>
    </g>
    <!-- Row keyboard menus expose the same jumps without nested buttons or
         adding every graph arrow to the virtual list's Tab sequence. -->
    <g
      v-for="jump in visibleJumps"
      :key="`${jump.direction}:${jump.lane}`"
      :data-graph-jump="jump.direction"
      :data-graph-target="jump.targetSha"
      class="graph-jump cursor-pointer"
      @click.stop="emit('jump', jump)"
      @dblclick.stop.prevent
    >
      <title>{{ jumpTitle(jump) }}</title>
      <rect :x="cx(jump.lane) - 6" y="0" width="12" :height="height" fill="transparent" />
      <path
        :d="jumpPath(jump)"
        :stroke="laneColor(jump.color)"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        fill="none"
      />
    </g>
    <circle
      :cx="cx(graph.lane)"
      :cy="cy()"
      r="3.5"
      :fill="laneColor(graph.color)"
      class="stroke-background"
      stroke-width="1.5"
    >
      <title v-if="graphTitle">{{ graphTitle }}</title>
    </circle>
  </svg>
</template>

<style scoped>
@media (hover: hover) {
  .graph-jump:hover rect {
    fill: var(--color-hover-surface);
  }

  .graph-jump:hover path {
    stroke-width: 3;
  }
}
</style>
