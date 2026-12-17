<script setup lang="ts">
import { computed } from "vue";
import { DropdownMenuItem as MenuItem } from "reka-ui";
import { Check, FolderOpen, GitBranch, GitFork, Plus } from "@lucide/vue";
import ProjectBadge from "./ProjectBadge.vue";
import { useI18n } from "vue-i18n";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useWorkspaceOpen } from "@/composables/useWorkspaceOpen";
import { folderDisplayName, workspacePathKey } from "@/lib/workspacePath";

const props = defineProps<{ submenu?: boolean }>();
const itemComponent = computed(() => (props.submenu ? MenuItem : "button"));
const emit = defineEmits<{ close: []; action: [id: "Git.Init" | "Git.Clone"] }>();
const { t } = useI18n();
const workspace = useWorkspaceStore();
const { pending, openFolder, openRecent } = useWorkspaceOpen();
const isCurrent = (path: string) =>
  !!workspace.folderPath && workspacePathKey(path) === workspacePathKey(workspace.folderPath);
const recent = computed(() => {
  const seen = new Set<string>();
  return workspace.recent
    .filter((path) => {
      const key = workspacePathKey(path);
      if (seen.has(key) || (!props.submenu && isCurrent(path))) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 20);
});
const name = (path: string) => folderDisplayName(path) || path;
function selectAction(id: "Git.Init" | "Git.Clone") {
  if (pending.value) return;
  emit("close");
  emit("action", id);
}
async function choose(path?: string) {
  if (pending.value || (path && isCurrent(path))) return;
  emit("close");
  if (path) await openRecent(path);
  else await openFolder();
}
</script>

<template>
  <button
    v-if="!submenu"
    type="button"
    role="menuitem"
    :disabled="pending"
    class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent focus-visible:bg-accent disabled:opacity-50"
    @click="selectAction('Git.Init')"
  >
    <Plus class="h-4 w-4 shrink-0 text-muted-foreground" />{{ t("actions.createRepo") }}
  </button>
  <component
    :is="itemComponent"
    :as="submenu ? 'button' : undefined"
    type="button"
    role="menuitem"
    :disabled="pending"
    class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent focus-visible:bg-accent disabled:opacity-50"
    @click="!submenu && choose()"
    @select="choose()"
  >
    <FolderOpen class="h-4 w-4 shrink-0" />{{ t("welcome.open") }}
  </component>
  <button
    v-if="!submenu"
    type="button"
    role="menuitem"
    :disabled="pending"
    class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] hover:bg-accent focus-visible:bg-accent disabled:opacity-50"
    @click="selectAction('Git.Clone')"
  >
    <GitFork class="h-4 w-4 shrink-0 text-muted-foreground" />{{ t("actions.clone") }}
  </button>
  <div role="separator" class="my-1 border-t" />
  <template v-if="!submenu && workspace.folderPath">
    <div class="px-2 py-1 text-xs font-medium text-muted-foreground">{{ t("toolbar.currentProject") }}</div>
    <div class="flex min-w-0 items-start gap-2 rounded px-2 py-1.5" :title="workspace.folderPath">
      <ProjectBadge :path="workspace.folderPath" />
      <span class="min-w-0 flex-1">
        <span class="block truncate text-[13px] font-medium">{{ name(workspace.folderPath) }}</span>
        <span class="block truncate text-xs text-muted-foreground" data-current-project-path>{{ workspace.folderPath }}</span>
        <span v-if="workspace.branch" class="mt-1 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <GitBranch aria-hidden="true" class="size-3 shrink-0" />
          <span class="truncate">{{ workspace.branch.detached ? `HEAD (${workspace.branch.head})` : workspace.branch.head }}</span>
        </span>
      </span>
      <Check aria-hidden="true" class="size-4 shrink-0 text-muted-foreground" />
    </div>
    <div role="separator" class="my-1 border-t" />
  </template>
  <div class="px-2 py-1 text-[11px] font-medium text-muted-foreground">
    {{ t("toolbar.recentProjects") }}
  </div>
  <p v-if="!recent.length" class="px-2 py-3 text-xs text-muted-foreground">
    {{ t("welcome.noRecent") }}
  </p>
  <div v-else :class="!submenu ? 'max-h-72 overflow-y-auto overscroll-contain' : undefined">
    <component
      :is="itemComponent"
      :as="submenu ? 'button' : undefined"
      v-for="path in recent"
      :key="path"
      type="button"
      role="menuitem"
      :disabled="pending || isCurrent(path)"
      :aria-current="isCurrent(path) ? 'page' : undefined"
      :aria-label="path"
      :title="path"
      class="flex w-full min-w-0 items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent disabled:opacity-60"
      @click="!submenu && choose(path)"
      @select="choose(path)"
    >
      <FolderOpen v-if="submenu" class="h-4 w-4 shrink-0 text-muted-foreground" />
      <ProjectBadge v-else :path="path" />
      <span class="min-w-0 flex-1"
        ><span class="block truncate text-[13px]">{{ name(path) }}</span
        ><span class="block truncate text-[11px] text-muted-foreground">{{ path }}</span></span
      >
      <Check
        v-if="isCurrent(path)"
        class="h-3.5 w-3.5 shrink-0"
        :aria-label="t('toolbar.currentProject')"
      />
    </component>
  </div>
</template>
