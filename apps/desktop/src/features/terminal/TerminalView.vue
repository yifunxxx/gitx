<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowReactive, watch } from "vue";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  Plus,
  ChevronDown,
  X,
  Copy,
  ClipboardPaste,
  Eraser,
  LoaderCircle,
  CircleAlert,
  Terminal as TerminalIcon,
} from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { isTauri } from "@/lib/utils";
import { formatErrorMessage } from "@/lib/errors";
import { cancellableWait } from "@/lib/cancellableWait";
import { readClipboardText, writeClipboardText } from "@/lib/clipboard";
import type { TerminalShell } from "@/lib/backend/bindings";
import { TerminalConnection } from "./terminalConnection";
import { terminalSize } from "./terminalSize";
import { isTerminalToggle } from "./terminalShortcut";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import { markContextHandled } from "@/lib/contextMenu";
import {
  terminalDirectoryRequests,
  takeTerminalDirectoryRequest,
} from "./terminalDirectoryRequest";

const props = defineProps<{ visible: boolean }>();
const { t } = useI18n();
const workspace = useWorkspaceStore();
const host = ref<HTMLElement | null>(null);
const activeId = ref(0);
const profileMenu = ref<{ x: number; y: number } | null>(null);
const profileTrigger = ref<HTMLButtonElement | null>(null);
const newTerminalButton = ref<HTMLButtonElement | null>(null);
const profiles = [
  { shell: "powershell", name: "PowerShell" },
  { shell: "cmd", name: "Command Prompt" },
] as const;

function toggleProfiles() {
  if (profileMenu.value) {
    profileMenu.value = null;
    return;
  }
  const trigger = profileTrigger.value;
  if (!trigger || trigger.disabled) return;
  const rect = trigger.getBoundingClientRect();
  profileMenu.value = { x: rect.left, y: rect.bottom + 3 };
}

function launchProfile(shell: TerminalShell) {
  profileMenu.value = null;
  void create(undefined, undefined, shell);
}
const panelError = ref("");
const pasting = ref(false);
let pasteGeneration = 0;
let cancelPaste: (() => void) | undefined;
function invalidatePaste() {
  ++pasteGeneration;
  cancelPaste?.();
  cancelPaste = undefined;
  pasting.value = false;
}
const menu = ref<{ key: number; x: number; y: number } | null>(null);
const menuActions = ["copy", "paste", "selectAll", "clear"] as const;
function openMenu(event: MouseEvent | KeyboardEvent) {
  if (event instanceof MouseEvent) markContextHandled(event);
  else {
    event.preventDefault();
    event.stopPropagation();
  }
  const session = active.value;
  if (!session) return;
  const rect = session.element.getBoundingClientRect();
  menu.value = {
    key: session.key,
    x: event instanceof MouseEvent ? event.clientX : rect.left + 12,
    y: event instanceof MouseEvent ? event.clientY : rect.top + 12,
  };
}
function closeMenu() {
  menu.value = null;
  if (props.visible) active.value?.terminal.focus();
}
function menuAction(action: (typeof menuActions)[number]) {
  const session = sessions.find((candidate) => candidate.key === menu.value?.key);
  closeMenu();
  if (!session) return;
  if (action === "copy") void copy(session);
  if (action === "paste") void paste(session);
  if (action === "selectAll") session.terminal.selectAll();
  if (action === "clear") session.terminal.clear();
}
const desktop = isTauri();
const windows = navigator.userAgent.includes("Windows");
const directory = computed(() => workspace.repoPath || workspace.folderPath);
const sessions = shallowReactive<Session[]>([]);
type Session = {
  key: number;
  cwd: string;
  label: string;
  status: "starting" | "running" | "exited" | "failed" | "closing" | "close-failed";
  closeError: string;
  error: string;
  clipboardError: string;
  clipboardRequest: number;
  clipboardCancel?: () => void;
  code: number | null;
  terminal: Terminal;
  fit: FitAddon;
  connection: TerminalConnection;
  element: HTMLDivElement;
  cancel: (() => void)[];
};
let serial = 0;
let disposed = false;
let observer: ResizeObserver | undefined;
let themeObserver: MutationObserver | undefined;
let frame = 0;
const active = computed(() => sessions.find((session) => session.key === activeId.value));
function sessionError(session: Session) {
  return [session.closeError, session.error, session.clipboardError].filter(Boolean).join("\n");
}
const displayedError = computed(() =>
  [active.value && sessionError(active.value), panelError.value].filter(Boolean).join("\n"),
);
function update(session: Session, fields: Partial<Session>) {
  Object.assign(session, fields);
}
function isLive(session: Session) {
  return !disposed && sessions.includes(session);
}
function cancelClipboard(session: Session) {
  ++session.clipboardRequest;
  session.clipboardCancel?.();
  session.clipboardCancel = undefined;
}
function colors() {
  const css = getComputedStyle(document.documentElement);
  const color = (name: string, fallback: string) => {
    const [channels, alpha] = (css.getPropertyValue(name).trim() || fallback).split("/");
    // xterm's canvas fallback rejects translucent space-separated CSS colors.
    const rgb = channels.trim().split(/\s+/).join(", ");
    return alpha === undefined ? `rgb(${rgb})` : `rgba(${rgb}, ${alpha.trim()})`;
  };
  return {
    background: color("--background", "20 20 23"),
    foreground: color("--foreground", "225 225 230"),
    cursor: color("--foreground", "225 225 230"),
    cursorAccent: color("--background", "20 20 23"),
    selectionBackground: color("--selection", "55 85 135"),
    selectionForeground: color("--selection-foreground", "225 225 230"),
  };
}
function fitActive() {
  frame = 0;
  const session = active.value;
  if (!props.visible || !host.value?.clientWidth || !host.value.clientHeight || !session) return;
  const proposed = session.fit.proposeDimensions();
  const size = proposed && terminalSize(proposed.cols, proposed.rows);
  if (!size) return;
  session.terminal.resize(size.cols, size.rows);
  session.connection.resize(size.cols, size.rows);
}
function scheduleFit() {
  if (!frame && !disposed) frame = requestAnimationFrame(fitActive);
}
async function activate(key: number, focus = true) {
  activeId.value = key;
  await nextTick();
  if (disposed) return;
  for (const session of sessions) session.element.hidden = session.key !== key;
  fitActive();
  if (focus && props.visible) active.value?.terminal.focus();
}
async function create(
  cwd = directory.value,
  current: () => boolean = () => true,
  shell: TerminalShell = "default",
) {
  if (!desktop || !cwd || !host.value || disposed || !current()) return;
  if (sessions.length >= 16) {
    panelError.value = t("terminal.sessionLimit");
    return;
  }
  panelError.value = "";
  const element = document.createElement("div");
  element.className = "h-full min-h-0 overflow-hidden";
  host.value.append(element);
  const terminal = new Terminal({
    cursorBlink: true,
    scrollback: 5000,
    fontSize: 12,
    lineHeight: 1.2,
    minimumContrastRatio: 4.5,
    fontFamily:
      getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim() ||
      "monospace",
    theme: colors(),
    allowProposedApi: false,
    disableStdin: true,
    windowsPty: windows ? { backend: "conpty" } : undefined,
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(element);
  const session = shallowReactive<Session>({
    key: ++serial,
    cwd,
    label: windows ? (shell === "cmd" ? "cmd" : "PowerShell") : "Shell",
    status: "starting",
    closeError: "",
    error: "",
    clipboardError: "",
    clipboardRequest: 0,
    code: null,
    terminal,
    fit,
    element,
    cancel: [],
    connection: undefined!,
  });
  session.connection = new TerminalConnection({
    output: (bytes, done) => terminal.write(bytes, done),
    opened: (info) => {
      terminal.options.disableStdin = false;
      update(session, { label: info.shell, cwd: info.cwd, status: "running" });
    },
    exited: (code) => {
      if (active.value === session) invalidatePaste();
      update(session, { code });
      if (session.status !== "closing" && session.status !== "close-failed")
        update(session, { status: "exited" });
      terminal.options.disableStdin = true;
    },
    error: (reason, source) => {
      if (!isLive(session)) return;
      if (source === "close") {
        update(session, {
          status: session.status === "closing" ? "closing" : "close-failed",
          closeError: t("terminal.closeFailedDetail", { error: formatErrorMessage(reason) }),
        });
        return;
      }
      session.error = formatErrorMessage(
        source === "input"
          ? t("terminal.inputFailed", { error: formatErrorMessage(reason) })
          : reason,
      );
      if (session.status === "starting") update(session, { status: "failed" });
    },
  });
  const inputSubscription = terminal.onData((data) => session.connection.write(data));
  session.cancel.push(() => inputSubscription.dispose());
  terminal.attachCustomKeyEventHandler((event) => {
    if (event.type !== "keydown") return true;
    if (event.defaultPrevented) return false;
    if (event.isComposing || event.keyCode === 229) {
      invalidatePaste();
      return true;
    }
    const matchesKey = (code: string, key: string) =>
      event.code === code || (!event.code && event.key.toLowerCase() === key);
    const mod = event.ctrlKey !== event.metaKey && !event.altKey;
    const pasteShortcut = mod && event.shiftKey && matchesKey("KeyV", "v");
    // New keyboard input changes the shell's insertion point. Parser replies
    // arrive through onData too, so they must not invalidate clipboard reads.
    if (!pasteShortcut && !["Control", "Shift", "Alt", "Meta", "CapsLock"].includes(event.key))
      invalidatePaste();
    if (isTerminalToggle(event)) return false;
    const menuShortcut =
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      ((!event.shiftKey && event.key === "ContextMenu") || (event.shiftKey && event.key === "F10"));
    if (menuShortcut) {
      event.preventDefault();
      if (!event.repeat) void openMenu(event);
      return false;
    }
    if (
      mod &&
      matchesKey("KeyC", "c") &&
      (event.shiftKey || (event.ctrlKey && terminal.hasSelection()))
    ) {
      event.preventDefault();
      if (!event.repeat) void copy(session);
      return false;
    }
    if (pasteShortcut) {
      event.preventDefault();
      if (!event.repeat) void paste(session);
      return false;
    }
    return true;
  });
  sessions.push(session);
  await activate(session.key);
  if (!current()) {
    await close(session);
    return;
  }
  if (!disposed && sessions.includes(session)) {
    void session.connection.start({
      cwd: session.cwd,
      shell,
      cols: terminal.cols,
      rows: terminal.rows,
    });
  }
}
async function close(session: Session) {
  if (!sessions.includes(session) || session.status === "closing") return;
  cancelClipboard(session);
  update(session, { status: "closing", closeError: "" });
  session.terminal.options.disableStdin = true;
  if (active.value === session) {
    invalidatePaste();
    menu.value = null;
  }
  const closed = await session.connection.close();
  if (disposed) return;
  if (!closed) {
    update(session, { status: "close-failed" });
    return;
  }
  await removeSession(session);
}
async function removeSession(session: Session) {
  const index = sessions.indexOf(session);
  if (index < 0) return;
  cancelClipboard(session);
  sessions.splice(index, 1);
  panelError.value = "";
  session.cancel.forEach((cancel) => cancel());
  session.terminal.dispose();
  session.element.remove();
  if (!disposed && activeId.value === session.key) {
    const next = sessions[Math.min(index, sessions.length - 1)]?.key ?? 0;
    await activate(next);
    if (!next && props.visible) newTerminalButton.value?.focus();
  }
}
async function copy(session = active.value) {
  if (!session || !isLive(session) || !session.terminal.hasSelection()) return;
  invalidatePaste();
  cancelClipboard(session);
  const request = session.clipboardRequest;
  session.clipboardError = "";
  let cancel: (() => void) | undefined;
  try {
    const wait = cancellableWait(writeClipboardText(session.terminal.getSelection()));
    session.clipboardCancel = cancel = wait.cancel;
    await wait.result;
  } catch (reason) {
    if (isLive(session) && request === session.clipboardRequest)
      session.clipboardError = formatErrorMessage(reason);
  } finally {
    if (session.clipboardCancel === cancel) session.clipboardCancel = undefined;
  }
}
async function paste(session = active.value) {
  if (
    !session ||
    session.status !== "running" ||
    disposed ||
    !props.visible ||
    active.value !== session ||
    pasting.value
  )
    return;
  const request = ++pasteGeneration;
  cancelClipboard(session);
  const clipboardRequest = session.clipboardRequest;
  const opener = document.activeElement;
  const current = () => {
    const focused = document.activeElement;
    return (
      !disposed &&
      request === pasteGeneration &&
      clipboardRequest === session.clipboardRequest &&
      props.visible &&
      active.value === session &&
      sessions.includes(session) &&
      session.status === "running" &&
      (focused === opener ||
        focused === document.body ||
        (focused !== null && session.element.contains(focused)))
    );
  };
  pasting.value = true;
  session.clipboardError = "";
  let cancel: (() => void) | undefined;
  try {
    const wait = cancellableWait(readClipboardText());
    session.clipboardCancel = cancelPaste = cancel = wait.cancel;
    const result = await wait.result;
    if (result.cancelled || !current()) return;
    session.terminal.paste(result.value);
    session.terminal.focus();
  } catch (reason) {
    if (current()) session.clipboardError = formatErrorMessage(reason);
  } finally {
    if (session.clipboardCancel === cancel) session.clipboardCancel = undefined;
    if (cancelPaste === cancel) cancelPaste = undefined;
    // A canceled read may settle after another session starts a new request.
    if (request === pasteGeneration) pasting.value = false;
  }
}
function clear() {
  active.value?.terminal.clear();
  active.value?.terminal.focus();
}
function sessionKey(event: KeyboardEvent, index: number) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;
  const next =
    event.key === "ArrowRight"
      ? (index + 1) % sessions.length
      : event.key === "ArrowLeft"
        ? (index + sessions.length - 1) % sessions.length
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? sessions.length - 1
            : null;
  if (next === null) return;
  event.preventDefault();
  void activate(sessions[next]!.key, false);
  (event.currentTarget as HTMLElement).closest('[role="tablist"]')
    ?.querySelector<HTMLButtonElement>(`[data-session-key="${sessions[next]!.key}"]`)
    ?.focus();
}
watch(
  () => [activeId.value, props.visible, directory.value, workspace.navigationToken()] as const,
  () => {
    invalidatePaste();
    menu.value = null;
    profileMenu.value = null;
  },
  { flush: "sync" },
);
watch(
  host,
  (element) => {
    observer?.disconnect();
    themeObserver?.disconnect();
    if (!element) return;
    observer = new ResizeObserver(scheduleFit);
    observer.observe(element);
    themeObserver = new MutationObserver(() => {
      for (const session of sessions) session.terminal.options.theme = colors();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "data-palette", "style"],
    });
  },
  { flush: "post" },
);
let openingRequested = false;
watch(
  () => [props.visible, directory.value, host.value, terminalDirectoryRequests.value] as const,
  async ([visible]) => {
    if (!visible) {
      menu.value = null;
      return;
    }
    await nextTick();
    if (disposed || !props.visible || !host.value || openingRequested) return;
    if (terminalDirectoryRequests.value.length) {
      openingRequested = true;
      try {
        while (terminalDirectoryRequests.value.length && !disposed && props.visible) {
          const request = takeTerminalDirectoryRequest();
          if (request?.current()) await create(request.cwd, request.current);
        }
      } finally {
        openingRequested = false;
      }
      return;
    }
    if (!sessions.length) await create();
    else await activate(activeId.value);
  },
  { immediate: true, flush: "post" },
);
onBeforeUnmount(() => {
  disposed = true;
  invalidatePaste();
  observer?.disconnect();
  themeObserver?.disconnect();
  if (frame) cancelAnimationFrame(frame);
  for (const session of sessions.slice()) {
    void session.connection.close();
    void removeSession(session);
  }
});
</script>

<template>
  <div
    class="flex h-full min-h-0 flex-col text-xs"
    data-terminal-panel
    @keydown="!isTerminalToggle($event) && $event.stopPropagation()"
  >
    <div class="flex min-h-8 shrink-0 items-center gap-1 border-b px-2 py-1">
      <span class="shrink-0 pr-1 font-medium">{{ t("toolWindows.terminal") }}</span>
      <div
        class="flex min-w-0 items-center gap-1 overflow-x-auto"
        role="tablist"
        :aria-label="t('terminal.sessions')"
      >
        <div
          v-for="(session, index) in sessions"
          :key="session.key"
          :data-terminal-tab="session.key"
          class="flex shrink-0 items-center rounded-md hover:bg-accent"
          :class="activeId === session.key ? 'bg-accent' : 'text-muted-foreground'"
        >
          <button
            type="button"
            role="tab"
            :data-session-key="session.key"
            :aria-selected="activeId === session.key"
            :tabindex="activeId === session.key ? 0 : -1"
            :title="session.cwd"
            class="flex shrink-0 items-center gap-1 rounded-l-md py-1 pl-2 pr-1"
            @click="activate(session.key)"
            @keydown="sessionKey($event, index)"
          >
            <TerminalIcon class="size-3.5" /> {{ session.key }}: {{ session.label }}
            <span
              v-if="sessionError(session)"
              data-terminal-error
              role="img"
              :aria-label="t('terminal.hasError')"
              :title="sessionError(session)"
              class="text-destructive"
            >
              <CircleAlert class="size-3.5" aria-hidden="true" />
            </span>
            <span v-if="session.status === 'exited'"
              >({{ t("terminal.exited", { code: session.code ?? "?" }) }})</span
            >
            <span v-else-if="session.status === 'starting'">…</span>
            <span v-else-if="session.status === 'failed'">({{ t("terminal.failed") }})</span>
            <span v-else-if="session.status === 'closing'">({{ t("terminal.closing") }})</span>
            <span v-else-if="session.status === 'close-failed'"
              >({{ t("terminal.closeFailed") }})</span
            >
          </button>
          <button
            type="button"
            :title="t('terminal.close')"
            :aria-label="activeId === session.key ? t('terminal.close') : t('terminal.closeSession', { name: `${session.key}: ${session.label}` })"
            :aria-busy="session.status === 'closing'"
            :disabled="session.status === 'closing'"
            class="mr-0.5 rounded p-1 text-muted-foreground hover:bg-hover-surface hover:text-foreground disabled:opacity-40"
            @click="close(session)"
          >
            <LoaderCircle
              v-if="session.status === 'closing'"
              class="size-3 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
            <X v-else class="size-3" aria-hidden="true" />
          </button>
        </div>
      </div>
      <button
        ref="newTerminalButton"
        type="button"
        :title="t('terminal.new')"
        :aria-label="t('terminal.new')"
        class="rounded p-1 hover:bg-accent disabled:opacity-40"
        :disabled="!desktop || !directory || sessions.length >= 16"
        @click="create()"
      >
        <Plus class="size-4" />
      </button>
      <button
        v-if="windows"
        ref="profileTrigger"
        type="button"
        :title="t('terminal.profile')"
        :aria-label="t('terminal.profile')"
        aria-haspopup="menu"
        :aria-expanded="!!profileMenu"
        :disabled="!desktop || !directory || sessions.length >= 16"
        class="shrink-0 rounded p-1 hover:bg-accent disabled:opacity-40"
        @click="toggleProfiles"
        @keydown.down.prevent="!profileMenu && toggleProfiles()"
      >
        <ChevronDown class="size-3.5" aria-hidden="true" />
      </button>
      <span class="flex-1" />
      <button
        type="button"
        :title="t('terminal.copy')"
        :aria-label="t('terminal.copy')"
        class="rounded p-1 hover:bg-accent disabled:opacity-40"
        :disabled="!active"
        @click="copy()"
      >
        <Copy class="size-3.5" />
      </button>
      <button
        type="button"
        :title="t('terminal.paste')"
        :aria-label="t('terminal.paste')"
        :aria-busy="pasting"
        class="rounded p-1 hover:bg-accent disabled:opacity-40"
        :disabled="active?.status !== 'running' || pasting"
        @click="paste()"
      >
        <LoaderCircle v-if="pasting" class="size-3.5 animate-spin motion-reduce:animate-none" />
        <ClipboardPaste v-else class="size-3.5" />
      </button>
      <button
        type="button"
        :title="t('terminal.clear')"
        :aria-label="t('terminal.clear')"
        class="rounded p-1 hover:bg-accent disabled:opacity-40"
        :disabled="!active"
        @click="clear"
      >
        <Eraser class="size-3.5" />
      </button>
    </div>
    <p
      v-if="displayedError"
      role="alert"
      class="max-h-16 overflow-auto whitespace-pre-line break-words px-2 py-1 text-destructive"
    >
      {{ displayedError }}
    </p>
    <p
      v-if="active"
      :title="active.cwd"
      class="truncate px-2 py-0.5 text-[10px] text-muted-foreground"
    >
      {{ t("terminal.startedIn") }} {{ active.cwd }}
    </p>
    <div v-if="!desktop" class="p-4 text-muted-foreground">{{ t("terminal.desktopOnly") }}</div>
    <div v-else-if="!directory && !sessions.length" class="p-4 text-muted-foreground">
      {{ t("terminal.openFolder") }}
    </div>
    <div v-else-if="!sessions.length" class="p-4 text-muted-foreground">
      {{ t("terminal.empty") }}
    </div>
    <div
      ref="host"
      data-terminal-host
      class="min-h-0 flex-1 overflow-hidden p-1"
      @contextmenu="openMenu"
      @compositionstart.capture="invalidatePaste"
      @beforeinput.capture="invalidatePaste"
      @paste.capture="invalidatePaste"
    />
    <ContextMenuSurface
      :label="t('terminal.profile')"
      :open="!!profileMenu"
      :anchor-x="profileMenu?.x ?? 0"
      :anchor-y="profileMenu?.y ?? 0"
      :width="166"
      :estimated-height="66"
      min-width-class="min-w-40"
      :resolve-return-focus="() => profileTrigger"
      @close="profileMenu = null"
    >
      <button
        v-for="item in profiles"
        :key="item.shell"
        type="button"
        role="menuitem"
        class="block w-full rounded px-2 py-1.5 text-left text-xs hover:bg-accent focus:bg-accent focus:outline-none"
        @click="launchProfile(item.shell)"
      >
        {{ item.name }}
      </button>
    </ContextMenuSurface>
    <ContextMenuSurface
      :label="t('toolWindows.terminal')"
      :open="!!menu"
      :anchor-x="menu?.x ?? 0"
      :anchor-y="menu?.y ?? 0"
      :width="230"
      :estimated-height="136"
      @close="closeMenu"
    >
      <div>
        <button
          v-for="action in menuActions"
          :key="action"
          type="button"
          role="menuitem"
          class="block w-full rounded px-2 py-1.5 text-left text-xs hover:bg-accent focus:bg-accent focus:outline-none disabled:opacity-40"
          :disabled="
            action === 'paste'
              ? active?.status !== 'running' || pasting
              : action === 'copy'
                ? !active?.terminal.hasSelection()
                : !active
          "
          @click="menuAction(action)"
        >
          {{ t(`terminal.${action}`) }}
        </button>
      </div>
    </ContextMenuSurface>
  </div>
</template>
