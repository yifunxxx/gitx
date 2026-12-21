<script setup lang="ts">
import { detectPlatform } from "@/actions/keymap";
import { isTauri } from "@/lib/utils";
import { onMounted, onUnmounted, ref } from "vue";
import { macTitleBarHeight } from "./macTitleBar";

const isMac = detectPlatform() === "mac";
const fullscreen = ref(false);
const height = ref(macTitleBarHeight(""));
let unlisten: (() => void) | undefined;

async function readOsVersion() {
  if (!isTauri()) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const version = await invoke<string>("macos_os_version");
    height.value = macTitleBarHeight(version);
  } catch {
    height.value = macTitleBarHeight("");
  }
}

async function syncFullscreen() {
  if (!isTauri()) {
    fullscreen.value = false;
    return;
  }
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    fullscreen.value = await getCurrentWindow().isFullscreen();
  } catch {
    fullscreen.value = false;
  }
}

onMounted(async () => {
  if (!isMac) return;
  await readOsVersion();
  await syncFullscreen();
  if (!isTauri()) return;
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    unlisten = await getCurrentWindow().onResized(() => {
      void syncFullscreen();
    });
  } catch {
    unlisten = undefined;
  }
});

onUnmounted(() => {
  unlisten?.();
});
</script>

<template>
  <!-- Native traffic lights sit on this strip; hide it in fullscreen like GitHub Desktop. -->
  <div
    v-if="isMac && !fullscreen"
    class="mac-window-titlebar shrink-0"
    data-tauri-drag-region
    :style="{ height: `${height}px` }"
  />
</template>

<style scoped>
.mac-window-titlebar {
  width: 100%;
  background: rgb(var(--dbx-chrome));
  border-bottom: 1px solid rgb(var(--border));
}
</style>
