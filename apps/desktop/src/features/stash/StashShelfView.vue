<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { ArchiveRestore, Check, Plus, RefreshCw, Trash2 } from "@lucide/vue";
import { Pane, Splitpanes } from "splitpanes";
import StashChanges from "./StashChanges.vue";
import { formatCommitTime } from "@/lib/commitTime";
import type { StashEntry } from "@/lib/backend";
import { Button } from "@/components/ui/button";
import { useStashShelfStore } from "@/stores/stashShelfStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useI18n } from "vue-i18n";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import { markContextHandled } from "@/lib/contextMenu";
import VirtualList from "@/components/common/VirtualList.vue";
import ShelfList from "./ShelfList.vue";

const props = defineProps<{
  mode: "combined" | "stash" | "shelf";
  embedded?: boolean;
}>();

const { t } = useI18n();
const store = useStashShelfStore();
const workspace = useWorkspaceStore();
const reinstateIndex = ref(false);
const refreshTick = ref(0);
async function refresh() {
  await store.refresh();
  refreshTick.value++;
}
function label(entry: StashEntry) {
  const match = /^(?:WIP on|On) ([^:]+):\s*([\s\S]*)$/.exec(entry.message);
  return { message: match?.[2]?.trim() || entry.message, branch: entry.branch ?? match?.[1] };
}
const stashRows = ref<HTMLElement | null>(null);
function labelSplitter() {
  stashRows.value?.closest("[data-stash-layout]")?.querySelector(".splitpanes__splitter")?.setAttribute("aria-label", t("stash.resizePanes"));
}
const stashList = ref<{ scrollToIndex: (index: number) => void } | null>(null);
async function focusStash(index: number) {
  const sha = store.stashes[index]?.sha;
  if (!sha) return;
  stashList.value?.scrollToIndex(index);
  await nextTick();
  const row = Array.from(
    stashRows.value?.querySelectorAll<HTMLButtonElement>("[data-stash-sha]") ?? [],
  ).find((element) => element.dataset.stashSha === sha);
  row?.focus({ preventScroll: true });
}
const menu = ref<{
  sha: string;
  x: number;
  y: number;
  repository: number;
  navigation: number;
} | null>(null);

function closeMenu(restoreFocus = true) {
  const sha = menu.value?.sha;
  menu.value = null;
  if (restoreFocus && sha) {
    const index = store.stashes.findIndex((entry) => entry.sha === sha);
    void focusStash(index);
  }
}

watch(
  () => [workspace.repoPath, workspace.navigationToken(), props.mode],
  () => closeMenu(false),
);
watch(
  () => store.stashes,
  () => {
    if (menu.value && !store.stashes.some((entry) => entry.sha === menu.value!.sha))
      closeMenu(false);
  },
);

function openMenu(sha: string, event: MouseEvent | KeyboardEvent) {
  if (event instanceof MouseEvent) markContextHandled(event);
  else {
    event.preventDefault();
    event.stopPropagation();
  }
  if (store.busy) return;
  const row = event.currentTarget as HTMLElement;
  store.selectedStashSha = sha;
  row.focus();
  const rect = row.getBoundingClientRect();
  menu.value = {
    sha,
    x: event instanceof MouseEvent ? event.clientX : rect.left + 12,
    y: event instanceof MouseEvent ? event.clientY : rect.bottom,
    repository: store.repositoryToken(),
    navigation: workspace.navigationToken(),
  };
}

function runMenu(action: "apply" | "pop" | "branch" | "drop" | "clear") {
  const target = menu.value;
  closeMenu();
  if (
    !target ||
    target.repository !== store.repositoryToken() ||
    target.navigation !== workspace.navigationToken()
  )
    return;
  const sha = target.sha;
  if (!store.stashes.some((entry) => entry.sha === sha)) return;
  if (action === "apply") void store.applyStash(sha, reinstateIndex.value);
  if (action === "pop") void store.popStash(sha, reinstateIndex.value);
  if (action === "branch") void store.promptStashBranch(sha);
  if (action === "drop") void store.dropStash(sha);
  if (action === "clear") void store.clearStashes();
}

function stashKey(event: KeyboardEvent, index: number) {
  if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
  const entry = store.stashes[index];
  if (!entry) return;
  if ((!event.shiftKey && event.key === "ContextMenu") || (event.shiftKey && event.key === "F10")) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) void openMenu(entry.sha, event);
    return;
  }
  if (event.shiftKey) return;
  if (event.key === "Delete") {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat && !store.busy) void store.dropStash(entry.sha);
    return;
  }
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? store.stashes.length - 1
        : event.key === "ArrowDown"
          ? Math.min(store.stashes.length - 1, index + 1)
          : event.key === "ArrowUp"
            ? Math.max(0, index - 1)
            : null;
  if (next == null) return;
  event.preventDefault();
  event.stopPropagation();
  store.selectedStashSha = store.stashes[next]!.sha;
  void focusStash(next);
}

const showStashes = computed(() => props.mode === "combined" || props.mode === "stash");
const showShelves = computed(() => props.mode === "combined" || props.mode === "shelf");

watch(
  [() => workspace.repoPath, () => workspace.isRepo, () => workspace.appliedOpenToken?.()],
  () => {
    if (workspace.isRepo) void store.refresh();
  },
  { immediate: true },
);

async function newStash() {
  await store.promptStash();
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col text-xs">
    <div v-if="showShelves || !embedded || store.loading" class="flex min-h-8 shrink-0 flex-wrap items-center gap-1 border-b px-2">
      <span v-if="!embedded" class="font-medium">
        {{
          props.mode === "combined"
            ? t("toolWindows.stashesShelves")
            : props.mode === "stash"
              ? t("toolWindows.stash")
              : t("toolWindows.shelf")
        }}
      </span>
      <span role="status" class="ml-auto text-muted-foreground">
        {{ store.loading ? t("common.loading") : "" }}
      </span>
      <Button
        v-if="showShelves"
        size="xs"
        variant="ghost"
        :disabled="!workspace.isRepo || store.busy"
        @click="store.promptImportShelf()"
      >
        {{ t("shelf.importPatch") }}
      </Button>
      <Button
        v-if="!showStashes"
        size="xs"
        variant="ghost"
        :disabled="!workspace.isRepo || store.busy || store.loading"
        @click="store.refresh()"
        >{{ t("actions.refreshStatus") }}</Button
      >
    </div>

    <div v-if="store.error" role="alert" class="px-2 py-1 text-destructive">{{ store.error }}</div>
    <div v-if="showStashes" class="flex min-h-0 flex-1 flex-col" :class="showShelves ? 'basis-3/4 border-b' : ''">
      <fieldset :disabled="store.busy" role="toolbar" :aria-label="t('stash.section')" class="flex min-h-8 min-w-0 shrink-0 flex-wrap items-center gap-1 border-b px-2">
        <Button size="icon" class="size-6" variant="ghost" :aria-label="t('actions.refreshStatus')" :title="t('actions.refreshStatus')" :disabled="store.loading || !workspace.isRepo" @click="refresh"><RefreshCw class="size-4" /></Button>
        <Button size="icon" class="size-6" variant="ghost" :aria-label="t('stash.create')" :title="t('stash.create')" :disabled="!workspace.isRepo" @click="newStash"><Plus class="size-4" /></Button>
        <span class="mx-1 h-4 w-px bg-border" aria-hidden="true" />
        <template v-for="{ action, icon } in [{ action: 'apply', icon: Check }, { action: 'pop', icon: ArchiveRestore }, { action: 'drop', icon: Trash2 }] as const" :key="action">
          <Button size="icon" class="size-6" variant="ghost" :aria-label="t(`stash.${action}`)" :title="t(`stash.${action}`)" :disabled="!store.selectedStash" @click="() => {
            const sha = store.selectedStash?.sha;
            if (!sha) return;
            if (action === 'apply') void store.applyStash(sha, reinstateIndex);
            if (action === 'pop') void store.popStash(sha, reinstateIndex);
            if (action === 'drop') void store.dropStash(sha);
          }"><component :is="icon" class="size-4" /></Button>
        </template>
        <label v-if="store.selectedStash" class="ml-auto flex shrink-0 items-center gap-1 text-muted-foreground"><input v-model="reinstateIndex" type="checkbox" />{{ t('stash.reinstateIndex') }}</label>
      </fieldset>
      <Splitpanes v-if="store.stashes.length" horizontal class="min-h-0 flex-1" data-stash-layout @ready="labelSplitter">
        <Pane :size="35" :min-size="20" class="flex min-h-0 flex-col overflow-hidden">
          <div ref="stashRows" class="flex min-h-0 flex-1 flex-col" :aria-label="t('stash.section')">
            <VirtualList ref="stashList" :items="store.stashes" :item-height="24" :get-key="(s) => s.sha" class="min-h-0 flex-1" preserve-scroll-anchor>
              <template #default="{ item: s, index }">
                <button :data-stash-sha="s.sha" type="button" data-entry="stash"
                  :tabindex="store.selectedStashSha === s.sha || (!store.selectedStash && index === 0) ? 0 : -1"
                  :title="`${store.stashRefOf(s)}: ${s.message}${s.time ? `\n${formatCommitTime(s.time)}` : ''}`"
                  :aria-pressed="store.selectedStashSha === s.sha"
                  class="mx-1 flex h-full w-[calc(100%_-_8px)] min-w-0 cursor-pointer items-center gap-2 rounded px-2 text-left hover:bg-accent/50 focus-visible:outline focus-visible:outline-ring"
                  :class="store.selectedStashSha === s.sha ? 'bg-accent' : ''"
                  @click="store.selectedStashSha = s.sha" @contextmenu="openMenu(s.sha, $event)" @keydown="stashKey($event, index)">
                  <span class="min-w-0 flex-1 truncate">{{ label(s).message }}</span>
                  <span v-if="s.time" class="shrink-0 text-[10px] text-muted-foreground">{{ formatCommitTime(s.time) }}</span>
                  <span v-if="label(s).branch" class="max-w-[25%] truncate text-muted-foreground">{{ label(s).branch }}</span>
                </button>
              </template>
            </VirtualList>
          </div>
        </Pane>
        <Pane :min-size="25" class="min-h-0 overflow-hidden">
          <StashChanges v-if="store.selectedStash" :key="store.selectedStash.sha" :sha="store.selectedStash.sha" :refresh="refreshTick" />
          <p v-else class="px-3 py-2 text-muted-foreground">{{ t('stash.selectToInspect') }}</p>
        </Pane>
      </Splitpanes>
      <p v-else-if="!store.loading && !store.error" class="px-3 py-2 text-muted-foreground">{{ t('stash.empty') }}</p>
    </div>
    <div v-if="showShelves" class="min-h-0 flex-1 overflow-auto" :class="showStashes ? 'basis-1/4' : ''">
      <ShelfList />
    </div>
    <ContextMenuSurface
      :label="t('stash.section')"
      :open="!!menu"
      :anchor-x="menu?.x ?? 0"
      :anchor-y="menu?.y ?? 0"
      :width="220"
      :estimated-height="160"
      @close="closeMenu()"
    >
      <div>
        <button
          v-for="action in ['apply', 'pop', 'branch', 'drop', 'clear'] as const"
          :key="action"
          type="button"
          role="menuitem"
          class="block w-full rounded px-2 py-1.5 text-left text-xs hover:bg-accent focus:bg-accent focus:outline-none disabled:opacity-50"
          :class="action === 'drop' ? 'text-destructive' : ''"
          :disabled="store.busy"
          @click="runMenu(action)"
        >
          {{ t(action === "branch" ? "stash.unstashAs" : `stash.${action}`) }}
        </button>
      </div>
    </ContextMenuSurface>
  </div>
</template>
