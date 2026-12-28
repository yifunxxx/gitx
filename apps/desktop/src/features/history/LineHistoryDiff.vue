<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { Columns2, Rows2 } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { buildCollapsedSides } from "@/features/diff/collapsedDiff";
import CodeMirrorDiff from "@/features/diff/CodeMirrorDiff.vue";
import type { DiffHunk, HistoryCommit } from "@/lib/backend";
import { lineChanges } from "./lineChanges";
import { LOCAL_LINE } from "@/stores/lineHistory";

const props = defineProps<{ commit: HistoryCommit; hunks: DiffHunk[]; base?: string }>();
const { t } = useI18n();
const host = ref<HTMLElement | null>(null);
const left = ref<InstanceType<typeof CodeMirrorDiff> | null>(null);
const right = ref<InstanceType<typeof CodeMirrorDiff> | null>(null);
const changes = computed(() => lineChanges(props.hunks));
const sides = computed(() => buildCollapsedSides(changes.value));
const isLocal = computed(() => props.commit.sha === LOCAL_LINE);
const before = computed(() =>
  isLocal.value
    ? props.base?.slice(0, 7)
    : props.commit.parents.length === 1
      ? props.commit.parents[0]?.slice(0, 7)
      : "",
);
const after = computed(() => (isLocal.value ? t("lineHistory.local") : props.commit.shortSha));
const narrow = ref(false);
const choice = ref<boolean>();
const unified = computed(() => choice.value ?? narrow.value);
const switchLabel = computed(() => t(unified.value ? "diff.sideBySide" : "diff.unified"));
let observer: ResizeObserver | undefined;
onMounted(() => {
  if (!host.value || typeof ResizeObserver === "undefined") return;
  observer = new ResizeObserver(([entry]) => {
    if (entry?.contentRect.width) narrow.value = entry.contentRect.width < 540;
  });
  observer.observe(host.value);
});
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <div ref="host" class="flex h-full min-h-0 flex-col" data-line-preview>
    <div class="flex h-8 shrink-0 items-center border-b bg-dbx-chrome text-xs">
      <span
        class="min-w-0 flex-1 truncate px-2 text-muted-foreground"
        :title="commit.origPath ?? commit.pathAtCommit"
      >
        {{ t("lineHistory.before") }} <span class="font-mono">{{ before }}</span>
        <span v-if="commit.origPath" class="ml-1">{{ commit.origPath }}</span>
      </span>
      <span class="min-w-0 flex-1 truncate px-2" :title="commit.pathAtCommit">
        {{ t("lineHistory.after") }} <span class="font-mono">{{ after }}</span>
        <span class="ml-1 text-muted-foreground">{{ commit.pathAtCommit }}</span>
      </span>
      <Button
        size="xs"
        variant="ghost"
        :aria-label="switchLabel"
        :title="switchLabel"
        data-line-view-mode
        @click="choice = !unified"
      >
        <Columns2 v-if="unified" class="size-3.5" />
        <Rows2 v-else class="size-3.5" />
      </Button>
    </div>
    <div v-if="!changes.length" class="p-4 text-xs text-muted-foreground">
      {{ t(commit.parents.length > 1 ? "lineHistory.merge" : "diff.noDifferences") }}
    </div>
    <div v-else-if="unified" class="min-h-0 flex-1">
      <CodeMirrorDiff
        side="unified"
        unified
        text=""
        :hunks="changes"
        :paint-key="commit.sha"
        :file-path="commit.pathAtCommit"
      />
    </div>
    <div v-else class="grid min-h-0 flex-1 grid-cols-2 divide-x">
      <CodeMirrorDiff
        ref="left"
        side="left"
        :text="sides.left.text"
        :hunks="changes"
        :paint-key="commit.sha"
        :file-path="commit.origPath ?? commit.pathAtCommit"
        :changed-lines="sides.left.changed"
        :line-map="sides.left.lineMap"
        @scroll="right?.applyScroll($event.left, $event.top)"
      />
      <CodeMirrorDiff
        ref="right"
        side="right"
        :text="sides.right.text"
        :hunks="changes"
        :paint-key="commit.sha"
        :file-path="commit.pathAtCommit"
        :changed-lines="sides.right.changed"
        :line-map="sides.right.lineMap"
        @scroll="left?.applyScroll($event.left, $event.top)"
      />
    </div>
  </div>
</template>
