<script setup lang="ts">
import { useId } from "vue";
import { Check, Copy, GitCommitHorizontal, ListTree, RefreshCw, X } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import type { useFileBlame } from "./fileBlame";
import LineHistoryAction from "./LineHistoryAction.vue";
import FileBlameOptions from "./FileBlameOptions.vue";
import { formatCommitTime } from "@/lib/commitTime";

const { blame } = defineProps<{ blame: ReturnType<typeof useFileBlame> }>();
const { menu, active, busy, ignore, blockedReason } = blame;
const { t } = useI18n();
const reasonId = useId();
</script>

<template>
  <ContextMenuSurface
    :open="!!menu"
    :anchor-x="menu?.x ?? 0"
    :anchor-y="menu?.y ?? 0"
    :width="menu?.line ? 288 : menu?.target ? 264 : 228"
    :estimated-height="
      (menu?.line ? 244 : active ? 112 : menu && blockedReason ? 94 : 48) + (menu?.target ? 32 : 0)
    "
    :label="t('blame.menu')"
    @close="blame.closeMenu"
  >
    <div class="max-w-72">
      <template v-if="menu?.line">
        <div class="px-2 py-1.5 text-xs" :class="{ 'opacity-60': busy }">
          <div class="truncate font-medium" :title="menu.line.summary">
            {{ menu.line.notCommitted ? t("blame.local") : menu.line.summary }}
          </div>
          <div v-if="!menu.line.notCommitted" class="mt-1 flex gap-2 text-muted-foreground">
            <span class="font-mono">{{ menu.line.sha.slice(0, 8) }}</span>
            <span class="truncate" :title="menu.line.author">{{ menu.line.author }}</span>
            <span class="shrink-0">{{ formatCommitTime(menu.line.authorTime, "compact") }}</span>
          </div>
        </div>
        <template v-if="!menu.line.notCommitted">
          <button
            type="button"
            role="menuitem"
            data-blame-action="log"
            :disabled="busy"
            @click="blame.runLineAction('log')"
          >
            <ListTree />{{ t("blame.showLog") }}
          </button>
          <button
            type="button"
            role="menuitem"
            data-blame-action="copy"
            :disabled="busy"
            :title="busy ? undefined : menu.line.sha"
            @click="blame.runLineAction('copy')"
          >
            <Copy />{{ t("log.copyRevision") }}
          </button>
        </template>
        <div role="separator" class="my-1 h-px bg-border" />
      </template>
      <button
        type="button"
        role="menuitem"
        data-blame-action="toggle"
        :disabled="!active && !!blockedReason"
        :aria-describedby="!active && blockedReason ? reasonId : undefined"
        @click="blame.toggle"
      >
        <X v-if="active" /><GitCommitHorizontal v-else />
        {{ t(active ? "blame.hide" : "blame.show") }}
      </button>
      <p
        v-if="!active && blockedReason"
        :id="reasonId"
        class="px-2 pb-1.5 text-xs text-muted-foreground"
      >
        {{ blockedReason }}
      </p>
      <LineHistoryAction v-if="menu?.target" :target="menu.target" />
      <template v-if="active">
        <FileBlameOptions @close="blame.closeMenu" />
        <button
          type="button"
          role="menuitemcheckbox"
          data-blame-action="ignore"
          :aria-checked="ignore"
          :disabled="busy"
          @click="blame.toggleIgnore"
        >
          <Check :class="{ invisible: !ignore }" />{{ t("blame.ignore") }}
        </button>
        <button
          type="button"
          role="menuitem"
          data-blame-action="refresh"
          :disabled="busy"
          @click="blame.load"
        >
          <RefreshCw :class="{ 'animate-spin motion-reduce:animate-none': busy }" />
          {{ t(busy ? "blame.loading" : "blame.refresh") }}
        </button>
      </template>
    </div>
  </ContextMenuSurface>
</template>
