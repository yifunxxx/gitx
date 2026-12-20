<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { GitCommitHorizontal, ChevronRight, Check } from "@lucide/vue";
import { useLogStore } from "@/stores/logStore";
import { useLayoutStore } from "@/stores/layoutStore";
import { useChangesStore } from "@/stores/changesStore";

const { t } = useI18n();
const log = useLogStore();
const changes = useChangesStore();
const layout = useLayoutStore();
</script>

<template>
  <header class="flex h-10 shrink-0 items-center gap-2 border-b px-3">
    <h1 class="text-[13px] font-semibold">{{ t('repoNav.history') }}</h1>
    <span class="truncate text-[11px] text-muted-foreground">{{ t('repoNav.loaded', { count: log.commits.length }) }}</span>
    <button v-if="changes.changeCount" type="button"
      class="ml-auto flex items-center gap-1 rounded-md bg-primary/10 px-2 py-1 text-xs hover:bg-primary/20"
      @click="layout.commitContent = 'changes'; layout.showLeftTab('commit')">
      <GitCommitHorizontal class="size-4" /> {{ t('repoNav.pending') }} · {{ changes.changeCount }}
      <ChevronRight class="size-3.5" />
    </button>
    <span v-else-if="changes.snapshot && !changes.error" class="ml-auto flex items-center gap-1 truncate text-xs text-muted-foreground">
      <Check class="size-3.5 text-success" /> {{ t("repoNav.clean") }}
    </span>
  </header>
</template>
