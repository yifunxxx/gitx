<script setup lang="ts">
import GlassMaterial from "@/components/glass/GlassMaterial.vue";
import { inject, nextTick, onBeforeUnmount, provide, ref, watch } from "vue";
import {
  placeContextMenu,
  placeSubmenu,
  refineMenuPlacement,
  type MenuPlacement,
} from "@/lib/contextMenu";

const props = withDefaults(
  defineProps<{
    open: boolean;
    anchorX: number;
    anchorY: number;
    width?: number;
    estimatedHeight?: number;
    /** Keep compact pickers attached to their trigger; let their content shrink to the space below. */
    preferBelow?: boolean;
    /** Let a flex child scroll while surrounding controls stay in place. */
    scrollInside?: boolean;
    minWidthClass?: string;
    label?: string;
    panelId?: string;
    role?: "menu" | "dialog";
    /** Resolve the opener by logical identity when its DOM can be recycled. */
    resolveReturnFocus?: () => HTMLElement | null;
    submenuAnchor?: HTMLElement | null;
    focusOnOpen?: boolean;
  }>(),
  {
    width: 240,
    estimatedHeight: 320,
    minWidthClass: "min-w-48",
    role: "menu",
    focusOnOpen: true,
  },
);

const emit = defineEmits<{
  close: [];
  pointerenter: [event: PointerEvent];
  pointerleave: [event: PointerEvent];
}>();

type MenuFamily = {
  register: (element: HTMLElement) => () => void;
  restoreFocus: () => void;
  dismiss: () => void;
};
const parentMenu = inject<MenuFamily | undefined>("gitx-context-menu-family", undefined);
const children = new Set<HTMLElement>();
let unregister: (() => void) | undefined;
provide<MenuFamily>("gitx-context-menu-family", {
  register(element) {
    children.add(element);
    const releaseParent = parentMenu?.register(element);
    return () => {
      children.delete(element);
      releaseParent?.();
    };
  },
  restoreFocus: () => (parentMenu ? parentMenu.restoreFocus() : restoreFocus()),
  dismiss: () => (parentMenu ? parentMenu.dismiss() : emit("close")),
});

const panel = ref<HTMLElement | null>(null);
let previousFocus: HTMLElement | null = null;
let resolveReturnFocus: (() => HTMLElement | null) | undefined;
let ownedPanel: HTMLElement | null = null;
let lastFocused: HTMLElement | null = null;
let observer: MutationObserver | undefined;
let generation = 0;
let disposed = false;
const positioned = ref(false);
let hovered: HTMLElement | null = null;
function highlight(item: HTMLElement | null) {
  if (hovered === item) return;
  hovered?.removeAttribute("data-pointer-active");
  hovered = item;
  hovered?.setAttribute("data-pointer-active", "");
}
function deactivate() {
  if (props.open) emit("close");
}
const itemSelector = 'button, [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';
const controlSelector =
  'button, input:not([type="hidden"]), textarea, select, a[href], [tabindex]:not([tabindex="-1"])';

function visible(element: HTMLElement) {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node.hidden || node.hasAttribute("inert") || node.getAttribute("aria-hidden") === "true")
      return false;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}
function items() {
  const selector = props.role === "dialog" ? controlSelector : itemSelector;
  return Array.from(panel.value?.querySelectorAll<HTMLElement>(selector) ?? []).filter(
    (item) => item.closest('[role="menu"], [role="dialog"]') === panel.value,
  );
}
function enabledItems() {
  return items().filter(
    (item) =>
      !item.matches(":disabled") && item.getAttribute("aria-disabled") !== "true" && visible(item),
  );
}
function focusItem(item: HTMLElement | undefined) {
  highlight(null);
  const target = item ?? panel.value;
  target?.focus({ preventScroll: true });
  item?.scrollIntoView?.({ block: "nearest" });
}
function syncItems() {
  if (props.role === "menu") for (const item of items()) item.tabIndex = -1;
  const active = document.activeElement;
  const available = enabledItems();
  if (hovered && !available.includes(hovered)) highlight(null);
  if (
    (active instanceof HTMLElement && items().includes(active) && !available.includes(active)) ||
    (active === document.body && lastFocused && !lastFocused.isConnected)
  )
    focusItem(props.role === "menu" ? available[0] : undefined);
}
function restoreFocus() {
  const active = document.activeElement;
  if (
    active !== document.body &&
    !(
      active &&
      (ownedPanel?.contains(active) || [...children].some((child) => child.contains(active)))
    )
  )
    return;
  // A supplied resolver returning null invalidates the opener; never fall back
  // to its old DOM node, which may now represent an unrelated list item.
  const target = resolveReturnFocus ? resolveReturnFocus() : previousFocus;
  if (target?.isConnected && visible(target)) target.focus({ preventScroll: true });
}
function endSession() {
  ++generation;
  positioned.value = false;
  highlight(null);
  window.removeEventListener("blur", deactivate);
  window.removeEventListener("resize", onViewportResize);
  window.removeEventListener("scroll", onAnchorScroll, true);
  observer?.disconnect();
  observer = undefined;
  restoreFocus();
  unregister?.();
  unregister = undefined;
  previousFocus = ownedPanel = lastFocused = null;
  resolveReturnFocus = undefined;
}
watch(
  () => props.open,
  async (open) => {
    if (!open) {
      endSession();
      return;
    }
    const request = ++generation;
    window.addEventListener("resize", onViewportResize);
    if (props.role === "menu" && !props.submenuAnchor) window.addEventListener("blur", deactivate);
    if (props.submenuAnchor) window.addEventListener("scroll", onAnchorScroll, true);
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    resolveReturnFocus = props.resolveReturnFocus;
    await nextTick();
    if (disposed || !props.open || request !== generation || !panel.value) return;
    ownedPanel = panel.value;
    if (props.submenuAnchor) unregister = parentMenu?.register(ownedPanel);
    syncItems();
    observer = new MutationObserver(syncItems);
    observer.observe(ownedPanel, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "disabled",
        "aria-disabled",
        "hidden",
        "aria-hidden",
        "inert",
        "style",
        "class",
      ],
    });
    // An intervening dialog/input must retain its focus while the menu mounts.
    if (
      props.focusOnOpen &&
      (document.activeElement === previousFocus || document.activeElement === document.body)
    )
      focusItem(props.role === "menu" ? enabledItems()[0] : undefined);
  },
  { immediate: true },
);

function ownTarget(event: Event) {
  const target = event.target;
  return target instanceof Element &&
    target.closest('[role="menu"], [role="dialog"]') === panel.value
    ? target
    : null;
}
function onKeydown(event: KeyboardEvent) {
  const target = ownTarget(event);
  if (!target) return;
  // Floating panels own their keystrokes; global Git shortcuts must not act on
  // the underlying selection while the user is reading or cancelling tasks.
  event.stopPropagation();
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  if (props.role === "dialog") {
    if (event.ctrlKey || event.metaKey || event.altKey || (event.shiftKey && event.key !== "Tab")) {
      if (event.key === "Enter" || event.key === " ") event.preventDefault();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (!event.repeat) emit("close");
    } else if (event.key === "Tab") {
      // Reading panels keep their scrollable content in the Tab order. Arrow,
      // Home/End and Page keys retain native scrolling instead of menu roving.
      event.preventDefault();
      const controls = [panel.value!, ...enabledItems()];
      const index = controls.indexOf(document.activeElement as HTMLElement);
      const next = event.shiftKey
        ? (index <= 0 ? controls.length : index) - 1
        : (index + 1) % controls.length;
      focusItem(controls[next] === panel.value ? undefined : controls[next]);
    } else if (event.repeat && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
    }
    return;
  }
  if (target.closest('input, textarea, select, [contenteditable="true"]')) return;
  const activation = event.key === "Enter" || event.key === " ";
  const navigation = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(
    event.key,
  );
  if (event.ctrlKey || event.metaKey || event.altKey || (event.shiftKey && event.key !== "Tab")) {
    // Prevent the browser from scrolling a focused command out of view even
    // though a modified key intentionally does not navigate the menu.
    if (activation || navigation) event.preventDefault();
    return;
  }
  if (
    event.key === "Escape" ||
    event.key === "Tab" ||
    (props.submenuAnchor && event.key === "ArrowLeft")
  ) {
    event.preventDefault();
    if (!event.repeat) {
      if (event.key === "Tab" && props.submenuAnchor && parentMenu) parentMenu.dismiss();
      else emit("close");
    }
    return;
  }
  const available = enabledItems();
  const index = available.indexOf(hovered ?? (document.activeElement as HTMLElement));
  if (event.key === "ArrowRight" && available[index]?.getAttribute("aria-haspopup") === "menu") {
    event.preventDefault();
    if (!event.repeat) available[index]!.click();
    return;
  }
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? available.length - 1
        : event.key === "ArrowDown"
          ? (index + 1) % available.length
          : event.key === "ArrowUp"
            ? index < 0
              ? available.length - 1
              : (index + available.length - 1) % available.length
            : null;
  if (next !== null) {
    event.preventDefault();
    focusItem(available[next]);
  } else if (activation) {
    event.preventDefault();
    if (!event.repeat && index >= 0) available[index]!.click();
  }
}
function onKeyup(event: KeyboardEvent) {
  const target = ownTarget(event);
  if (!target) return;
  event.stopPropagation();
  if (props.role === "dialog") return;
  if (
    !event.isComposing &&
    event.key === " " &&
    !target.closest('input, textarea, select, [contenteditable="true"]')
  )
    event.preventDefault();
}
function onActivate(event: MouseEvent) {
  if (props.role === "dialog") return;
  const item = ownTarget(event)?.closest<HTMLElement>(itemSelector);
  if (item && !enabledItems().includes(item)) {
    event.preventDefault();
    event.stopPropagation();
  } else if (item && item.getAttribute("aria-haspopup") !== "menu") {
    // Restore before the action creates a dialog, so that dialog remembers
    // the opener instead of a menu item that is about to be removed.
    if (props.submenuAnchor && parentMenu) parentMenu.restoreFocus();
    else restoreFocus();
  }
}
function onPointerMove(event: PointerEvent) {
  if (props.role === "dialog") return;
  if (event.pointerType === "touch") return;
  const item = ownTarget(event)?.closest<HTMLElement>(itemSelector);
  // Do not move DOM focus on every pointer event: WebView2 may lose the
  // hover paint. Keyboard navigation continues from this visual selection.
  if (!item || item.matches(':disabled, [aria-disabled="true"]')) return;
  // Transfer keyboard ownership once when crossing levels, never per row.
  if (panel.value && !panel.value.contains(document.activeElement) &&
    (props.submenuAnchor || [...children].some((child) => child.contains(document.activeElement))))
    panel.value.focus({ preventScroll: true });
  highlight(item);
}
onBeforeUnmount(() => {
  disposed = true;
  endSession();
});
const place = ref<MenuPlacement>(
  placeContextMenu(props.anchorX, props.anchorY, {
    width: props.width,
    estimatedHeight: props.estimatedHeight,
    preferBelow: props.preferBelow,
  }),
);

async function syncPlacement() {
  const request = generation;
  place.value = placeContextMenu(props.anchorX, props.anchorY, {
    width: props.width,
    estimatedHeight: props.estimatedHeight,
    preferBelow: props.preferBelow,
  });
  await nextTick();
  const el = panel.value;
  if (!el || disposed || !props.open || request !== generation) return;
  if (props.submenuAnchor) {
    const previous = el.style.maxHeight;
    el.style.maxHeight = "none";
    const height = Math.ceil(el.scrollHeight + el.offsetHeight - el.clientHeight);
    el.style.maxHeight = previous;
    place.value = placeSubmenu(
      props.submenuAnchor.getBoundingClientRect(),
      el.offsetWidth || props.width,
      height || props.estimatedHeight,
    );
  } else place.value = refineMenuPlacement(el, props.anchorX, props.anchorY, undefined, props.preferBelow);
  positioned.value = true;
}

function onAnchorScroll(event: Event) {
  if (
    props.submenuAnchor &&
    event.target instanceof Element &&
    event.target.contains(props.submenuAnchor)
  )
    emit("close");
}

function onViewportResize() {
  if (props.open && !disposed) void syncPlacement();
}

watch(
  () => [props.open, props.anchorX, props.anchorY, props.estimatedHeight, props.preferBelow] as const,
  ([open]) => {
    if (open) void syncPlacement();
  },
  { immediate: true },
);
defineExpose({ el: panel, focusFirst: () => focusItem(enabledItems()[0]) });
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0"
      :class="submenuAnchor ? 'pointer-events-none z-[10000]' : 'z-[9998]'"
      @pointerdown.self="role === 'menu' && emit('close')"
      @click="emit('close')"
      @contextmenu.prevent="emit('close')"
    >
      <div
        data-gitx-glass="surface"
        ref="panel"
        :id="panelId"
        :role="role"
        :data-positioned="positioned || undefined"
        :tabindex="role === 'dialog' ? 0 : -1"
        :aria-modal="role === 'dialog' ? true : undefined"
        :aria-label="label"
        class="context-menu-panel pointer-events-auto absolute z-[9999] overscroll-contain rounded-md border bg-popover p-1 shadow-lg ring-1 ring-foreground/10"
        :class="[
          minWidthClass,
          scrollInside ? 'flex flex-col overflow-hidden' : 'overflow-y-auto',
          {
            'focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px]':
              role === 'dialog',
          },
        ]"
        :style="{
          left: `${place.x}px`,
          top: `${place.y}px`,
          maxHeight: `${place.maxHeight}px`,
          // Avoid sub-pixel bleed past the viewport bottom.
          boxSizing: 'border-box',
          width: submenuAnchor ? `${width}px` : undefined,
          maxWidth: submenuAnchor ? 'calc(100vw - 20px)' : undefined,
        }"
        @contextmenu.stop.prevent
        @click.stop
        @click.capture="onActivate"
        @keydown="onKeydown"
        @keyup="onKeyup"
        @pointermove="onPointerMove"
        @pointerenter="emit('pointerenter', $event)"
        @pointerleave="emit('pointerleave', $event)"
        @focusin="lastFocused = $event.target as HTMLElement"
      >
        <GlassMaterial kind="surface" />
        <slot />
      </div>
    </div>
  </Teleport>
</template>
