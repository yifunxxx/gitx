<script setup lang="ts">
import GlassMaterial from "@/components/glass/GlassMaterial.vue";
import { useLayoutStore } from "@/stores/layoutStore";
import { useI18n } from "vue-i18n";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { activeFileDrag, currentFileDrag } from "@/features/file-tree/fileDrag";
import { useWorkspaceStore } from "@/stores/workspaceStore";

import {
  Archive, ArrowDownToLine, Bell, Check, ChevronRight, Ellipsis, Folder, GitBranch, GitCommitHorizontal,
  Layers, Terminal,
} from "@lucide/vue";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import { markContextHandled } from "@/lib/contextMenu";
import { useChangesStore } from "@/stores/changesStore";
import { dockSlots, isVcsTool, type DockSlot, type ToolWindowId } from "@/stores/toolDock";
import { useNotifications } from "@/composables/useNotifications";
import { useSettingsStore } from "@/stores/settingsStore";

const props = withDefaults(defineProps<{ side?: "left" | "right" }>(), { side: "left" });
const layout = useLayoutStore();
const workspace = useWorkspaceStore();
const { t } = useI18n();
let dragTimer: ReturnType<typeof setTimeout> | undefined;
function currentDrag() {
  return currentFileDrag(
    workspace.folderPath,
    workspace.navigationToken(),
    workspace.appliedOpenToken(),
  );
}
function hoverCommit(event: DragEvent) {
  const source = currentDrag();
  if (!source) {
    leaveCommit();
    return;
  }
  event.preventDefault();
  if (!dragTimer)
    dragTimer = setTimeout(() => {
      dragTimer = undefined;
      if (currentDrag() === source) layout.showLeftTab("commit");
    }, 450);
}
function leaveCommit() {
  clearTimeout(dragTimer);
  dragTimer = undefined;
}
watch(
  [
    activeFileDrag,
    () => workspace.folderPath,
    () => workspace.navigationToken(),
    () => workspace.appliedOpenToken(),
  ],
  leaveCommit,
  { flush: "sync" },
);
onBeforeUnmount(leaveCommit);

const changes = useChangesStore();
const count = computed(() => changes.changed.length + changes.unversioned.length + (changes.conflicted?.length ?? 0));
const settings = useSettingsStore();
const notices = useNotifications();
const unread = computed(() => notices.value.filter((notice) => !notice.read).length);
const icons = {
  notifications: Bell,
  file: Folder, commit: GitCommitHorizontal, git: GitBranch, updateInfo: ArrowDownToLine,
  stashesShelves: Layers, stash: Archive, shelf: Layers, terminal: Terminal,
};
const tools = computed(() => (Object.keys(icons) as ToolWindowId[]).filter((id) => {
  if (id === layout.activeVcsTool && layout.bottomOpen) return true;
  const combined = settings.settings?.git?.combineStashesAndShelves !== false;
  if (id === "stashesShelves") return combined;
  if (id === "stash" || id === "shelf") return !combined;
  return true;
}));
const groups = computed<DockSlot[]>(() =>
  props.side === "left"
    ? ["leftTop", "leftBottom", "bottomLeft"]
    : ["rightTop", "rightBottom", "bottomRight"],
);
function groupTools(slot: DockSlot) {
  return tools.value.filter((id) => layout.toolDock[id] === slot && (
    !layout.hiddenTools.includes(id) || (id === layout.activeVcsTool && layout.bottomOpen)
  ));
}
const visible = computed(
  () => props.side === "left" || groups.value.some((slot) => groupTools(slot).length),
);
function pressed(id: ToolWindowId) {
  if (id === "notifications") return layout.notificationsOpen;
  if (isVcsTool(id)) return layout.bottomOpen && layout.activeVcsTool === id;
  return (
    layout.activeLeftTab === id &&
    (id === "commit" && layout.commitTwMode === "float"
      ? !layout.floatingCommitClosed
      : layout.leftOpen)
  );
}
function toggle(id: ToolWindowId) {
  if (id === "notifications") {
    if (layout.notificationsOpen) layout.notificationsOpen = false;
    else layout.showTool(id);
    return;
  }
  if (isVcsTool(id)) {
    if (pressed(id)) layout.bottomOpen = false;
    else layout.showTool(id);
  } else layout.toggleLeftTab(id);
}
const menu = ref<{ id: ToolWindowId | null; x: number; y: number } | null>(null);
const moveAnchor = ref<HTMLElement | null>(null);
const moveSurface = ref<InstanceType<typeof ContextMenuSurface> | null>(null);
const moveKeyboard = ref(false);
let moveTimer: ReturnType<typeof setTimeout> | undefined;
function cancelMoveTimer() {
  clearTimeout(moveTimer);
  moveTimer = undefined;
}
function closeMove() {
  cancelMoveTimer();
  moveAnchor.value = null;
}
function showMove(event: Event, keyboard = true) {
  if (!keyboard && (event as PointerEvent).pointerType === "touch") return;
  cancelMoveTimer();
  const target = event.currentTarget as HTMLElement;
  if (keyboard) {
    moveKeyboard.value = true;
    moveAnchor.value = target;
    moveSurface.value?.focusFirst();
  } else if (!moveAnchor.value) {
    moveTimer = setTimeout(() => {
      moveKeyboard.value = false;
      moveAnchor.value = target;
    }, 120);
  }
}
function leaveMove(event: PointerEvent) {
  if (event.pointerType === "touch") return;
  cancelMoveTimer();
  if (!moveAnchor.value || (moveKeyboard.value && moveSurface.value?.el?.contains(document.activeElement))) return;
  const rect = moveSurface.value?.el?.getBoundingClientRect();
  const toward = rect && (event.movementX > 0 ? event.clientX <= rect.left : event.movementX < 0 && event.clientX >= rect.right);
  moveTimer = setTimeout(closeMove, toward ? 300 : 200);
}
onBeforeUnmount(cancelMoveTimer);
function openMenu(event: MouseEvent, id: ToolWindowId | null) {
  markContextHandled(event);
  const button = event.currentTarget as HTMLElement;
  button.focus({ preventScroll: true });
  const rect = button.getBoundingClientRect();
  menu.value = { id, x: event.clientX || rect.right, y: event.clientY || rect.top };
}
function close() {
  closeMove();
  menu.value = null;
}
function move(slot: DockSlot) {
  if (menu.value?.id) layout.moveTool(menu.value.id, slot);
  close();
}
</script>

<template>
  <aside
    v-if="visible"
    class="glass-chrome tool-stripe"
    :class="{ named: layout.showToolNames }"
    :data-stripe="side"
  >
    <template v-for="(slot, index) in groups" :key="slot">
      <div v-if="index === 2" class="flex-1" />
      <div v-if="index === 1 && groupTools(slot).length" class="my-0.5 w-5 border-t" />
      <button
        v-for="id in groupTools(slot)"
        :key="id"
        :data-tool="id"
        :data-dock="slot"
        data-gitx-glass="tab"
        type="button"
        :aria-pressed="pressed(id)"
        :aria-label="t(`toolWindows.${id}`)"
        :title="id === 'notifications' && unread ? t('notifications.unread', { count: unread }) : t(`toolWindows.${id}`)"
        @click="toggle(id)"
        @contextmenu="openMenu($event, id)"
        @dragover="id === 'commit' && hoverCommit($event)"
        @dragleave="leaveCommit"
        @drop.prevent="leaveCommit"
      >
        <GlassMaterial kind="tab" :pull="false" />
        <component :is="icons[id]" :size="19" :stroke-width="1.65" />
        <span v-if="id === 'commit' && count" class="change-badge">{{
          count > 99 ? "99+" : count
        }}</span>
        <span v-if="id === 'notifications' && unread" class="change-badge" data-notification-count>{{
          unread > 99 ? "99+" : unread
        }}</span>
        <span v-if="layout.showToolNames" class="max-w-full truncate">{{
          t(`toolWindows.${id}`)
        }}</span>
      </button>
      <button
        v-if="index === 1 && side === 'left'"
        type="button"
        data-tool="more"
        aria-haspopup="menu"
        :title="t('dock.more')"
        :aria-label="t('dock.more')"
        @click="openMenu($event, null)"
        @contextmenu="openMenu($event, null)"
      >
        <Ellipsis :size="18" />
      </button>
    </template>
  </aside>
  <ContextMenuSurface
    :open="!!menu"
    :anchor-x="menu?.x ?? 0"
    :anchor-y="menu?.y ?? 0"
    :width="215"
    :label="t('dock.more')"
    @close="close"
  >
    <template v-if="menu?.id">
      <button
        class="tool-option"
        role="menuitem"
        @click="
          layout.hideTool(menu.id);
          close();
        "
        @focus="closeMove"
      >
        {{ t("dock.hide") }}
      </button>
      <div role="separator" />
      <button
        class="tool-option"
        role="menuitem"
        aria-haspopup="menu"
        :aria-expanded="!!moveAnchor"
        @pointerenter="showMove($event, false)"
        @pointerleave="leaveMove"
        @click="showMove($event)"
      >
        {{ t("dock.move") }}<ChevronRight class="ml-auto" :size="14" />
      </button>
      <ContextMenuSurface
        :open="!!moveAnchor"
        :anchor-x="0"
        :anchor-y="0"
        :width="208"
        :label="t('dock.move')"
        :submenu-anchor="moveAnchor"
        ref="moveSurface"
        :focus-on-open="moveKeyboard"
        @pointerenter="cancelMoveTimer"
        @pointerleave="leaveMove"
        @close="closeMove"
      >
        <button
          v-for="slot in dockSlots"
          :key="slot"
          class="tool-option"
          role="menuitemradio"
          :aria-checked="layout.toolDock[menu.id] === slot"
          :data-destination="slot"
          :disabled="layout.toolDock[menu.id] === slot"
          @click="move(slot)"
        >
          <Check v-if="layout.toolDock[menu.id] === slot" class="absolute left-1" :size="14" />{{
            t(`dock.${slot}`)
          }}
        </button>
        <div role="separator" />
        <button
          role="menuitem"
          class="tool-option"
          @click="
            layout.resetToolDock();
            close();
          "
        >
          {{ t("dock.reset") }}
        </button>
      </ContextMenuSurface>
    </template>
    <template v-else>
      <button
        v-for="id in tools"
        :key="id"
        class="tool-option"
        role="menuitem"
        :data-restore="id"
        @click="
          layout.showTool(id);
          close();
        "
      >
        <component :is="icons[id]" class="absolute left-1" :size="15" />{{ t(`toolWindows.${id}`) }}
      </button>
      <button
        role="menuitem"
        class="tool-option"
        @click="
          layout.resetToolDock();
          close();
        "
      >
        {{ t("dock.reset") }}
      </button>
    </template>
    <div role="separator" />
    <button
      role="menuitemcheckbox"
      :aria-checked="layout.showToolNames"
      class="tool-option"
      @focus="closeMove"
      @click="
        layout.showToolNames = !layout.showToolNames;
        close();
      "
    >
      <Check v-if="layout.showToolNames" class="absolute left-1" :size="14" />{{ t("dock.names") }}
    </button>
  </ContextMenuSurface>
</template>

<style scoped>
.tool-stripe {
  display: flex;
  flex: 0 0 42px;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 3px 4px 5px;
  overflow-y: auto;
  background: transparent;
}
.tool-stripe.named {
  flex-basis: 66px;
}
.tool-stripe > button {
  position: relative;
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 3px;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 32px;
  padding: 5px 2px;
  color: rgb(var(--muted-foreground));
  font-size: 10px;
  line-height: 12px;
  border-radius: 6px;
}
.tool-stripe > button:hover {
  background: rgb(var(--hover-surface));
}
.tool-stripe > button[aria-pressed="true"] {
  color: rgb(var(--foreground));
  background: rgb(var(--foreground) / 0.12);
}
.change-badge {
  position: absolute;
  right: 0;
  top: 0;
  border-radius: 8px;
  background: rgb(var(--background));
  padding: 0 3px;
  font-size: 9px;
  font-weight: 600;
}
</style>
