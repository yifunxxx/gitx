<script setup lang="ts">
import GlassMaterial from "@/components/glass/GlassMaterial.vue";
import { ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import FileTypeIcon from "@/components/files/FileTypeIcon.vue";
import { X } from "@lucide/vue";
import {
  ContextMenuRoot,
  ContextMenuTrigger,
  ContextMenuPortal,
  ContextMenuContent,
  ContextMenuItem,
} from "reka-ui";

const props = defineProps<{
  tabKey: string;
  title: string;
  active: boolean;
  closable: boolean;
  hasOthers: boolean;
  hasRight: boolean;
  hasTabs: boolean;
  busy: boolean;
  menuEpoch: number;
  /** Unsaved edits — show a dirty mark on the tab. */
  dirty?: boolean;
  fileName?: string;
}>();
const emit = defineEmits<{
  activate: [];
  close: [scope: "current" | "others" | "right" | "all"];
}>();
const { t } = useI18n();
const open = ref(false);
const trigger = ref<HTMLButtonElement | null>(null);
watch(
  () => [props.menuEpoch, props.busy],
  () => {
    open.value = false;
  },
);

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
  if ((event.key === "ContextMenu" && !event.shiftKey) || (event.key === "F10" && event.shiftKey)) {
    event.preventDefault();
    event.stopPropagation();
    if (!props.busy) open.value = true;
  }
}

function close(scope: "current" | "others" | "right" | "all") {
  open.value = false;
  emit("close", scope);
}

function restoreFocus(event: Event) {
  event.preventDefault();
  const active = document.activeElement;
  // A close action may have opened a confirmation dialog or focused a surviving
  // tab. Restore only while focus still belongs to this dismissed menu.
  if (!active || active === document.body || active.closest("[data-editor-tab-menu]")) {
    trigger.value?.focus({ preventScroll: true });
  }
}
</script>

<template>
  <ContextMenuRoot v-model:open="open" :modal="false">
    <ContextMenuTrigger as-child :disabled="busy">
      <div
        data-gitx-glass="tab"
        class="glass-tab group flex h-[26px] shrink-0 items-center rounded-md"
        :data-active="active"
        :class="
          active
            ? 'bg-secondary text-foreground ring-1 ring-inset ring-border'
            : 'text-foreground hover:bg-accent'
        "
        @contextmenu.stop="trigger?.focus({ preventScroll: true })"
        @keydown="onKeydown"
      >
        <GlassMaterial kind="tab" :pull="false" />
        <button
          ref="trigger"
          type="button"
          :data-editor-key="tabKey"
          :title="dirty ? title + ' •' : title"
          :aria-pressed="active"
          :aria-label="dirty ? title + ' (unsaved)' : title"
          class="flex max-w-[180px] items-center gap-1.5 truncate rounded-md px-2 py-0.5 focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring"
          @click="emit('activate')"
        >
          <span
            v-if="dirty"
            class="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-foreground"
            aria-hidden="true"
          />
          <FileTypeIcon v-if="fileName" :name="fileName" class="size-3.5 shrink-0" />
          <span class="truncate">{{ title }}</span>
        </button>
        <button
          v-if="closable"
          type="button"
          tabindex="-1"
          :title="t('editorTabs.closeCurrent')"
          :aria-label="t('editorTabs.closeNamed', { title })"
          :disabled="busy"
          class="mr-1 rounded p-0.5 hover:bg-accent focus:opacity-100 group-hover:opacity-100 disabled:opacity-40"
          @click.stop="close('current')"
        >
          <X class="h-3 w-3" />
        </button>
      </div>
    </ContextMenuTrigger>
    <ContextMenuPortal>
      <ContextMenuContent
        data-gitx-glass="surface"
        data-editor-tab-menu
        class="dbx-floating-surface z-[9999] min-w-44 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10"
        loop
        :collision-padding="8"
        :aria-label="t('editorTabs.menu')"
        :style="{ maxHeight: 'var(--reka-context-menu-content-available-height)' }"
        @close-auto-focus="restoreFocus"
      >
        <GlassMaterial kind="surface" />
        <ContextMenuItem
          v-for="action in [
            { scope: 'current' as const, label: 'closeCurrent', enabled: closable },
            { scope: 'others' as const, label: 'closeOthers', enabled: hasOthers },
            { scope: 'right' as const, label: 'closeRight', enabled: hasRight },
            { scope: 'all' as const, label: 'closeAll', enabled: hasTabs },
          ]"
          :key="action.scope"
          :data-close-scope="action.scope"
          :disabled="busy || !action.enabled"
          class="cursor-default select-none rounded px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-hover-surface data-[disabled]:opacity-40"
          @select="close(action.scope)"
          >{{ t(`editorTabs.${action.label}`) }}</ContextMenuItem
        >
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>
