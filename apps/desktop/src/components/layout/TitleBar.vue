<script setup lang="ts">
import BranchSync from "@/features/branches/BranchSync.vue";
import {
  PanelsTopLeft, GitBranchPlus, CloudDownload, ArrowDown, ArrowUp, GitMerge, Archive, Network,
  ChevronDown,
  FolderOpen,
  LoaderCircle,
  GitBranch,
  Moon,
  Search,
  Settings,
  Sun,
} from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import WindowControls from "./WindowControls.vue";
import { useLayoutStore } from "@/stores/layoutStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useBranchesStore } from "@/stores/branchesStore";
import { useSyncStore } from "@/stores/syncStore";
import { runAction } from "@/actions";
import type { ActionContext } from "@/actions";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceOpen } from "@/composables/useWorkspaceOpen";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import RecentProjectsMenuItems from "./RecentProjectsMenuItems.vue";
import ProjectBadge from "./ProjectBadge.vue";
import { folderDisplayName } from "@/lib/workspacePath";

defineEmits<{ newBranch: [] }>();
const { t } = useI18n();
const tools = [
  ["fetch", CloudDownload, "Git.Fetch"], ["pull", ArrowDown, "Git.Pull"],
  ["push", ArrowUp, "Git.Push"], ["branch", GitBranchPlus, ""],
  ["merge", GitMerge, "Git.Merge"], ["stash", Archive, "Git.Stash"],
  ["remote", Network, "Git.Configure.Remotes"],
] as const;
const layout = useLayoutStore();
const workspace = useWorkspaceStore();
const branches = useBranchesStore();
const sync = useSyncStore();
const settings = useSettingsStore();
const { pending: opening, pendingPath } = useWorkspaceOpen();
const projectMenuOpen = ref(false);
const projectAnchor = ref({ x: 48, y: 40 });
watch(
  () => workspace.navigationToken(),
  () => {
    projectMenuOpen.value = false;
  },
);
function openProjectMenu(event: MouseEvent) {
  if (opening.value) return;
  if (event.currentTarget instanceof HTMLElement) {
    const rect = event.currentTarget.getBoundingClientRect();
    projectAnchor.value = { x: rect.left, y: rect.bottom + 4 };
  }
  projectMenuOpen.value = !projectMenuOpen.value;
}

const ctx = computed<ActionContext>(() => ({
  repoIds: workspace.toplevel ? [workspace.toplevel] : [],
  selection: {},
  source: "toolbar",
  place: "MainToolbar",
  folderPath: workspace.folderPath,
}));

const branchLabel = computed(() => {
  if (branches.checkingOut) return `${t("operations.checkout")} · ${branches.checkoutTargetName ?? "…"}`;
  if (!workspace.isRepo) return "—";
  const b = workspace.branch;
  if (!b) return "…";
  if (b.detached) return `HEAD (${b.head})`;
  return b.head;
});

const branchTitle = computed(() => {
  const b = workspace.branch;
  if (!b) return t("toolbar.branches");
  const up = b.upstream ? `${t("status.upstream")}: ${b.upstream}` : t("status.noUpstream");
  const fetched = branches.lastFetchAt
    ? `${t("status.lastFetch")}: ${new Date(branches.lastFetchAt).toLocaleTimeString()}`
    : null;
  return [up, fetched, b.behind && t("branchSync.incoming", { count: b.behind }), b.ahead && t("branchSync.outgoing", { count: b.ahead }), branches.hasUnfetched && t("branchSync.unfetched")].filter(Boolean).join("\n");
});

const isDark = computed(() => settings.appearanceDark);
function toolBusy(key: (typeof tools)[number][0]) {
  if (key === "fetch") return branches.fetching;
  if (key === "pull") return sync.pulling;
  if (key === "push") return sync.pushing;
  return false;
}
function toolLabel(key: (typeof tools)[number][0]) {
  if (key === "fetch" && branches.fetching) return t("branches.fetching");
  if (key === "pull" && sync.pulling) return t("syncUi.pulling");
  if (key === "push" && sync.pushing) return t("syncUi.pushing");
  return t("repoNav." + key);
}

async function run(id: string, source: ActionContext["source"] = "toolbar") {
  await runAction(id, { ...ctx.value, source, place: source });
}
</script>

<template>
  <header
    class="flex h-10 shrink-0 items-center gap-1 px-2"
    data-tauri-drag-region
  >
    <Tip :text="workspace.folderPath || t('toolbar.recentProjects')">
      <Button
        variant="ghost"
        size="sm"
        class="gap-1.5"
        :disabled="opening"
        :aria-busy="opening"
        :aria-label="t('toolbar.recentProjects')"
        aria-haspopup="menu"
        :aria-expanded="projectMenuOpen"
        @click="openProjectMenu"
      >
        <LoaderCircle v-if="opening" class="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
        <ProjectBadge v-else-if="workspace.folderPath" :path="workspace.folderPath" />
        <FolderOpen v-else class="h-3.5 w-3.5" />
        <span class="project-name max-w-[160px] truncate">
          {{
            opening
              ? `${t("common.loading")}${pendingPath ? ` ${folderDisplayName(pendingPath)}` : ""}`
              : workspace.folderPath
                ? folderDisplayName(workspace.folderPath)
                : t("welcome.openFolder")
          }}
        </span>
        <ChevronDown class="h-3 w-3 shrink-0 text-muted-foreground" />
      </Button>
    </Tip>

    <Tip :text="branchTitle" side="bottom">
      <button
        type="button"
        class="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-hover-surface hover:text-foreground hover:shadow-sm disabled:opacity-50"
        id="gitx-branch-picker"
        aria-haspopup="dialog"
        :aria-expanded="branches.popupOpen"
        :disabled="!workspace.isRepo"
        @click="branches.openPopup()"
      >
        <LoaderCircle v-if="branches.checkingOut" class="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
        <GitBranch v-else class="h-3.5 w-3.5" />
        <span class="max-w-[16vw] truncate" :title="branchLabel">{{ branchLabel }}</span>
        <BranchSync v-if="workspace.branch && !workspace.branch.detached && !branches.checkingOut"
          :behind="workspace.branch.behind ?? 0" :ahead="workspace.branch.ahead ?? 0"
          :unfetched="branches.hasUnfetched" :show-counts="!!layout.repositoryMode" />
        <ChevronDown aria-hidden="true" class="h-3 w-3" />
      </button>
    </Tip>

    <div v-if="layout.repositoryMode" class="repo-tools-slot flex-1" data-tauri-drag-region>
      <div class="repo-tools" role="group" :aria-label="t('repoNav.actions')">
      <button v-for="[key, icon, id] in tools" :key="key" type="button" :data-repo-action="key"
        :title="toolLabel(key)" :aria-label="toolLabel(key)"
        :aria-busy="toolBusy(key)"
        :disabled="branches.checkingOut || toolBusy(key)"
        @click="id ? run(id) : $emit('newBranch')">
        <LoaderCircle v-if="toolBusy(key)" class="size-4 animate-spin motion-reduce:animate-none" />
        <component :is="icon" v-else class="size-4" />
        <span>{{ toolLabel(key) }}</span>
      </button>
      </div>
    </div>
    <div v-else class="flex-1" data-tauri-drag-region />

    <div class="flex items-center gap-0.5">
      <Tip v-if="workspace.isRepo" :text="t(layout.classic ? 'repoNav.modern' : 'repoNav.classic')">
        <Button variant="ghost" size="icon" data-layout-switch
          :aria-label="t(layout.classic ? 'repoNav.modern' : 'repoNav.classic')"
          @click="layout.classic = !layout.classic">
          <PanelsTopLeft class="size-4" />
        </Button>
      </Tip>
      <Tip :text="isDark ? t('toolbar.themeLight') : t('toolbar.themeDark')">
        <Button
          variant="ghost"
          size="icon"
          :aria-label="isDark ? t('toolbar.themeLight') : t('toolbar.themeDark')"
          @click="settings.toggleTheme()"
        >
          <Sun v-if="isDark" class="h-3.5 w-3.5" />
          <Moon v-else class="h-3.5 w-3.5" />
        </Button>
      </Tip>
      <Tip :text="t('toolbar.findAction')">
        <Button
          variant="ghost"
          size="icon"
          :aria-label="t('toolbar.findAction')"
          @click="layout.findActionOpen = true"
        >
          <Search class="h-3.5 w-3.5" />
        </Button>
      </Tip>
      <Tip :text="t('toolbar.settings')">
        <Button
          variant="ghost"
          size="icon"
          :aria-label="t('toolbar.settings')"
          @click="run('Settings')"
        >
          <Settings class="h-3.5 w-3.5" />
        </Button>
      </Tip>
    </div>

    <WindowControls />
  </header>
  <ContextMenuSurface
    :label="t('toolbar.recentProjects')"
    :open="projectMenuOpen"
    :anchor-x="projectAnchor.x"
    :anchor-y="projectAnchor.y"
    :width="320"
    min-width-class="w-[320px] max-w-[calc(100vw-20px)]"
    :estimated-height="Math.min(288, workspace.recent.length * 46) + (workspace.folderPath ? 198 : 114)"
    @close="projectMenuOpen = false"
  >
    <RecentProjectsMenuItems @close="projectMenuOpen = false" @action="run" />
  </ContextMenuSurface>
</template>

<style scoped>
.repo-tools-slot { container-type: inline-size; min-width: 0; }
.repo-tools {
  width: fit-content; max-width: calc(100% - 20px); display: flex; align-items: center; gap: 2px; margin-left: 6px;
  padding-left: 9px; border-left: 1px solid rgb(var(--border));
  min-width: 0; overflow-x: auto; scrollbar-width: none;
}
.repo-tools button {
  display: inline-flex; flex: none; align-items: center; gap: 5px;
  padding: 0 8px; height: 28px; border-radius: 5px; font-size: 12px; white-space: nowrap;
}
.repo-tools button:hover { background: rgb(var(--hover-surface)); }
.repo-tools button:disabled { opacity: .5; }
.repo-tools button svg { color: rgb(var(--muted-foreground)); }
.repo-tools [data-repo-action="push"] svg { color: rgb(var(--success)); }
.repo-tools [data-repo-action="pull"] svg { color: rgb(var(--accent-ink)); }
.repo-tools [data-repo-action="branch"] { margin-left: 6px; }
@container (max-width: 580px) {
  .repo-tools button:nth-child(n+5) span { display: none; }
  .repo-tools button { padding: 0 6px; }
}
@container (max-width: 415px) {
  .repo-tools button span { display: none; }
  .repo-tools { margin: 0; padding-left: 4px; }
  .repo-tools button { padding: 0 5px; }
}
@media(max-width: 1060px) {
  #gitx-branch-picker span.truncate { max-width: 11vw; }
  header .project-name { max-width: 10vw; }
}
</style>
