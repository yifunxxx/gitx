<script setup lang="ts">
import GlassMaterial from "@/components/glass/GlassMaterial.vue";
import { ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import FileTypeIcon from "@/components/files/FileTypeIcon.vue";
import { X } from "@lucide/vue";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import { markContextHandled } from "@/lib/contextMenu";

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
  preview?: boolean;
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

const point = ref({ x: 0, y: 0 });
function show(event?: MouseEvent) {
  if (event) markContextHandled(event);
  if (props.busy || !trigger.value) return;
  trigger.value.focus({ preventScroll: true });
  const rect = trigger.value.getBoundingClientRect();
  point.value =
    event && (event.clientX || event.clientY)
      ? { x: event.clientX, y: event.clientY }
      : { x: rect.left, y: rect.bottom };
  open.value = true;
}
function onKeydown(event: KeyboardEvent) {
  if (
    event.isComposing ||
    event.repeat ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey
  )
    return;
  if (
    (event.key === "ContextMenu" && !event.shiftKey) ||
    (event.key === "F10" && event.shiftKey)
  ) {
    event.preventDefault();
    event.stopPropagation();
    show();
  }
}

function close(scope: "current" | "others" | "right" | "all") {
  open.value = false;
  emit("close", scope);
}
</script>

<template>
  <div
    data-gitx-glass="tab"
    class="glass-tab group flex h-[26px] shrink-0 items-center rounded-md"
    :data-active="active"
    :class="
      active
        ? 'bg-secondary text-foreground ring-1 ring-inset ring-border'
        : 'text-foreground hover:bg-accent'
    "
    @contextmenu="show"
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
      <FileTypeIcon
        v-if="fileName"
        :name="fileName"
        class="size-3.5 shrink-0"
      />
      <span class="truncate" :class="{ italic: preview }">{{ title }}</span>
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
  <ContextMenuSurface
    :open="open"
    :anchor-x="point.x"
    :anchor-y="point.y"
    :label="t('editorTabs.menu')"
    @close="open = false"
  >
    <button
      type="button"
      role="menuitem"
      v-for="action in [
        { scope: 'current' as const, label: 'closeCurrent', enabled: closable },
        { scope: 'others' as const, label: 'closeOthers', enabled: hasOthers },
        { scope: 'right' as const, label: 'closeRight', enabled: hasRight },
        { scope: 'all' as const, label: 'closeAll', enabled: hasTabs },
      ]"
      :key="action.scope"
      :data-close-scope="action.scope"
      :disabled="busy || !action.enabled"
      :data-disabled="busy || !action.enabled || undefined"
      @click="close(action.scope)"
    >
      {{ t(`editorTabs.${action.label}`) }}
    </button>
  </ContextMenuSurface>
</template>
