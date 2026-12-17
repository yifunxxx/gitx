import { computed, nextTick, onScopeDispose, watch, type Ref } from "vue";
import type { RefEntry } from "@/lib/backend";

export type BranchListHandle = {
  el?: HTMLElement;
  scrollToIndex(index: number): void;
};
type NavigableRow = { key: string; kind: "ref"; entry: RefEntry };
type ListRow = NavigableRow | { key: string; kind: string };

/** Navigate the full row model; only the destination's bounded DOM window mounts. */
export function useBranchListKeyboard<TRow extends ListRow>(
  rows: { readonly value: readonly TRow[] },
  list: Ref<BranchListHandle | null>,
  search: Ref<HTMLInputElement | null>,
  capture: () => { current(): boolean },
  openMenu: (entry: RefEntry, point: { x: number; y: number }) => void,
) {
  const navigation = computed(() => {
    const refs: { row: Extract<TRow, NavigableRow>; index: number }[] = [];
    const positions = new Map<string, number>();
    rows.value.forEach((row, index) => {
      if (row.kind !== "ref") return;
      positions.set(row.key, refs.length);
      refs.push({ row: row as Extract<TRow, NavigableRow>, index });
    });
    return { refs, positions };
  });
  let activeKey: string | null = null;
  let generation = 0;
  watch(
    rows,
    () => {
      ++generation;
      if (activeKey && !navigation.value.positions.has(activeKey)) activeKey = null;
    },
    { flush: "sync" },
  );
  onScopeDispose(() => {
    ++generation;
    activeKey = null;
  });

  function rowElement(target: EventTarget | null) {
    const row = target instanceof Element ? target.closest<HTMLElement>("[data-branch-key]") : null;
    return row && list.value?.el?.contains(row) ? row : null;
  }
  function onFocusIn(event: FocusEvent) {
    const row = rowElement(event.target);
    if (row) {
      ++generation;
      activeKey = row.dataset.branchKey ?? null;
    }
  }
  async function focusAt(position: number, menu = false) {
    const source = capture();
    const target =
      navigation.value.refs[Math.max(0, Math.min(navigation.value.refs.length - 1, position))];
    const port = list.value?.el;
    if (!source.current() || !target || !port) return;
    const request = ++generation;
    const previous = document.activeElement;
    activeKey = target.row.key;
    list.value?.scrollToIndex(target.index);
    await nextTick();
    if (request !== generation || !source.current() || list.value?.el !== port || !port.isConnected)
      return;
    // Recycling can move focus to the scrollport; intentional focus elsewhere wins.
    if (document.activeElement !== previous && document.activeElement !== port) return;
    const row = Array.from(port.querySelectorAll<HTMLElement>("[data-branch-key]")).find(
      (element) => element.dataset.branchKey === target.row.key,
    );
    const button = row?.querySelector<HTMLButtonElement>("[data-branch-target]");
    if (!button || button.disabled) return;
    button.focus({ preventScroll: true });
    if (menu) {
      const rect = button.getBoundingClientRect();
      openMenu(target.row.entry, { x: rect.left + 8, y: rect.bottom });
    }
  }
  function ignored(event: KeyboardEvent) {
    return (
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    );
  }
  function onSearchKeydown(event: KeyboardEvent) {
    if (
      event.target !== search.value ||
      ignored(event) ||
      event.shiftKey ||
      (event.key !== "ArrowDown" && event.key !== "ArrowUp") ||
      !navigation.value.refs.length
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    void focusAt(event.key === "ArrowDown" ? 0 : navigation.value.refs.length - 1);
  }
  function pageDestination(index: number, rowsPerPage: number, direction: 1 | -1) {
    const refs = navigation.value.refs;
    const target = (refs[Math.max(0, index)]?.index ?? 0) + direction * rowsPerPage;
    let low = 0;
    let high = refs.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (refs[mid]!.index < target) low = mid + 1;
      else high = mid;
    }
    // Prefer a ref beyond the page boundary, in the direction of travel.
    return direction < 0 && refs[low]?.index !== target ? low - 1 : low;
  }
  function onListKeydown(event: KeyboardEvent) {
    const port = list.value?.el;
    if (
      ignored(event) ||
      !port ||
      !(event.target instanceof Element) ||
      !port.contains(event.target)
    )
      return;
    const row = rowElement(event.target);
    if (!row && event.target !== port) return;
    const context =
      (event.key === "F10" && event.shiftKey) || (event.key === "ContextMenu" && !event.shiftKey);
    if (context) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) {
        const key = row?.dataset.branchKey ?? activeKey;
        const position = key ? navigation.value.positions.get(key) : undefined;
        if (position !== undefined) void focusAt(position, true);
      }
      return;
    }
    if (event.shiftKey) return;
    const index = activeKey ? (navigation.value.positions.get(activeKey) ?? -1) : -1;
    const page = Math.max(1, Math.floor(port.clientHeight / 28));
    const destination =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? navigation.value.refs.length - 1
          : event.key === "ArrowDown"
            ? index + 1
            : event.key === "ArrowUp"
              ? index < 0
                ? navigation.value.refs.length - 1
                : index - 1
              : event.key === "PageDown"
                ? pageDestination(index, page, 1)
                : event.key === "PageUp"
                  ? pageDestination(index, page, -1)
                  : null;
    if (destination === null) return;
    event.preventDefault();
    event.stopPropagation();
    void focusAt(destination);
  }
  return { onFocusIn, onListKeydown, onSearchKeydown };
}
