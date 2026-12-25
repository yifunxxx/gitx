<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { LoaderCircle } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { handleAuthFailure } from "@/composables/useCredentials";
import { Button } from "@/components/ui/button";
import { closeDialog, useDialogState } from "@/composables/useDialog";
import { useJobsStore } from "@/stores/jobsStore";
import { isAuthError } from "@/lib/auth";
import { getBackend } from "@/lib/backend";
import { isTauri } from "@/lib/utils";
import { toast } from "@/composables/useToast";
import { promptDialog } from "@/composables/useConfirm";
import { formatErrorMessage } from "@/lib/errors";
import { cloneDestination, cloneFolderName, validCloneFolderName } from "./cloneDestination";

const { t } = useI18n();
const dialog = useDialogState();
const dialogId = dialog.value?.id;
const form = ref<HTMLFormElement | null>(null);
const busy = ref(false);
const choosingDirectory = ref(false);
const directoryError = ref("");
const cancelling = ref(false);
const error = ref<string | null>(null);
let generation = 0;
let alive = true;
let suggested = "";
const url = ref("");
const dir = ref("");
const parentFieldFocused = ref(false);
const folderName = ref("");
const invalidFolder = computed(() => !!folderName.value && !validCloneFolderName(folderName.value));
const destination = computed(() => cloneDestination(dir.value, folderName.value));
const recursive = ref(false);
const shallow = ref(false);
const depth = ref(1);
const maxCloneDepth = 2_147_483_647;
const invalidDepth = computed(() => shallow.value && (
  !Number.isInteger(depth.value) || depth.value < 1 || depth.value > maxCloneDepth
));
const canSubmit = computed(() => !busy.value && !choosingDirectory.value && !!url.value.trim() && !!destination.value && !invalidDepth.value);
const openAfter = ref(true);
const urlStatus = ref<"checking" | "found" | "checkAuth" | "checkFailed" | null>(null);
let urlCheckTimer: ReturnType<typeof setTimeout> | null = null;
let cancelTimer: ReturnType<typeof setTimeout> | null = null;
const activeJobId = ref<string | null>(null);
const jobs = useJobsStore();
const activeJob = computed(() => jobs.running.find((job) => job.id === activeJobId.value));
let cancelRetryDelay = 50;

function invalidateUrlCheck() {
  ++generation;
  if (urlCheckTimer !== null) clearTimeout(urlCheckTimer);
  urlCheckTimer = null;
  urlStatus.value = null;
}

function suggestDirectory() {
  if (folderName.value && folderName.value !== suggested) return;
  folderName.value = suggested = cloneFolderName(url.value);
}
onMounted(async () => {
  // Disabled controls can leave WebView focus on body, outside the overlay.
  // Bubble after nested controls/hosts have had a chance to consume Escape.
  document.addEventListener("keydown", onEscape);
  if (isTauri()) {
    try {
      const { homeDir } = await import("@tauri-apps/api/path");
      const home = await homeDir();
      if (alive && !parentFieldFocused.value && !dir.value) dir.value = home;
    } catch {
      // The destination remains editable if the home directory is unavailable.
    }
  }
});
onUnmounted(() => {
  document.removeEventListener("keydown", onEscape);
  alive = false;
  invalidateUrlCheck();
  if (busy.value && activeJobId.value && !cancelling.value) {
    cancelling.value = true;
    void requestCancellation(activeJobId.value);
  }
});

watch(url, (v) => {
  invalidateUrlCheck();
  suggestDirectory();
  if (busy.value || !v.trim()) return;
  const gen = generation;
  urlCheckTimer = setTimeout(async () => {
    urlCheckTimer = null;
    urlStatus.value = "checking";
    try {
      const found = await getBackend().cloneCheckUrl({ url: v.trim() });
      if (alive && gen === generation) urlStatus.value = found ? "found" : "checkFailed";
    } catch (err) {
      if (alive && gen === generation) urlStatus.value = isAuthError(err) ? "checkAuth" : "checkFailed";
    }
  }, 600);
});

async function browse() {
  if (busy.value || choosingDirectory.value) return;
  choosingDirectory.value = true;
  directoryError.value = "";
  try {
    const selected = isTauri()
      ? await (await import("@tauri-apps/plugin-dialog")).open({ directory: true, multiple: false })
      : await promptDialog({
          title: t("clone.directory"),
          defaultValue: dir.value,
          allowEmpty: false,
        });
    if (alive && typeof selected === "string" && selected) dir.value = selected;
  } catch (err) {
    if (alive) directoryError.value = formatErrorMessage(err);
  } finally {
    choosingDirectory.value = false;
  }
}

async function cancel() {
  if (!busy.value) {
    closeDialog(null, dialogId);
    return;
  }
  if (cancelling.value) return;
  error.value = null;
  cancelRetryDelay = 50;
  cancelling.value = true;
  if (activeJobId.value) await requestCancellation(activeJobId.value);
}

function onEscape(event: KeyboardEvent) {
  if (
    event.key !== "Escape" ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.repeat ||
    event.defaultPrevented ||
    !alive ||
    dialogId === undefined ||
    dialog.value?.id !== dialogId
  )
    return;
  event.preventDefault();
  event.stopPropagation();
  void cancel();
}

async function requestCancellation(jobId: string) {
  if (activeJobId.value !== jobId || !cancelling.value) return;
  const retry = () => {
    if (activeJobId.value !== jobId || !cancelling.value) return;
    cancelTimer = setTimeout(() => void requestCancellation(jobId), cancelRetryDelay);
    cancelRetryDelay = Math.min(cancelRetryDelay * 2, 1000);
  };
  try {
    if (!(await getBackend().jobCancel(jobId))) retry();
  } catch (err) {
    if (activeJobId.value !== jobId) return;
    // The cancel IPC can reach Rust before clone_run registers its job. Keep
    // the user's cancellation intent until registration or clone completion.
    if ((err as { code?: string })?.code === "notFound") retry();
    else {
      if (alive) error.value = formatErrorMessage(err);
      cancelling.value = false;
    }
  }
}

async function ok() {
  if (!canSubmit.value) return;
  invalidateUrlCheck();
  directoryError.value = "";
  busy.value = true;
  error.value = null;
  cancelling.value = false;
  void nextTick(() => {
    if (alive && busy.value && !cancelling.value && dialog.value?.id === dialogId)
      form.value
        ?.querySelector<HTMLButtonElement>("[data-clone-cancel]")
        ?.focus({ preventScroll: true });
  });
  const request = {
    url: url.value.trim(),
    dir: destination.value,
    depth: shallow.value ? depth.value : null,
    branch: null,
    openAfter: openAfter.value,
    recursive: recursive.value,
  };
  const run = async () => {
    const jobId = crypto.randomUUID();
    cancelRetryDelay = 50;
    activeJobId.value = jobId;
    try {
      return await getBackend().cloneRun({ ...request, jobId });
    } finally {
      if (activeJobId.value === jobId) activeJobId.value = null;
      if (cancelTimer) clearTimeout(cancelTimer);
      cancelTimer = null;
    }
  };
  try {
    let result;
    try {
      result = await run();
    } catch (err) {
      if (cancelling.value || !alive) {
        if (alive) closeDialog(null, dialogId);
        return;
      }
      const retry = await handleAuthFailure(err, { url: request.url });
      if (cancelling.value || !alive) {
        if (alive) closeDialog(null, dialogId);
        return;
      }
      if (!retry) throw err;
      result = await run();
    }
    if (!alive) return;
    if (cancelling.value) {
      closeDialog(null, dialogId);
      return;
    }
    toast({ title: t("clone.done"), description: result.path });
    closeDialog(request.openAfter ? result.path : null, dialogId);
  } catch (err) {
    if (!alive) return;
    if (cancelling.value) closeDialog(null, dialogId);
    else error.value = formatErrorMessage(err);
  } finally {
    busy.value = false;
    cancelling.value = false;
  }
}
</script>

<template>
  <div
    class="fixed inset-0 z-[50] flex items-center justify-center bg-black/40 p-4"
    @keydown.esc.stop="onEscape"
  >
    <form
      ref="form"
      class="w-full max-w-lg rounded-lg border bg-popover p-4 shadow-lg"
      role="dialog"
      aria-modal="true"
      aria-labelledby="clone-title"
      @submit.prevent="ok"
    >
      <h2 id="clone-title" class="text-sm font-semibold">{{ t("clone.title") }}</h2>
      <label for="clone-url" class="mt-3 block text-[11px] text-muted-foreground">{{
        t("clone.url")
      }}</label>
      <input
        id="clone-url"
        v-model="url"
        aria-describedby="clone-url-status"
        :aria-busy="urlStatus === 'checking'"
        :disabled="busy"
        class="mt-1 h-8 w-full rounded-md border bg-background px-2 text-sm font-mono"
        autofocus
      />
      <p
        id="clone-url-status"
        aria-live="polite"
        aria-atomic="true"
        class="mt-1 flex min-h-4 items-center gap-1.5 text-[11px] leading-4"
        :class="urlStatus === 'checkFailed' ? 'text-destructive' : 'text-muted-foreground'"
      >
        <LoaderCircle v-if="urlStatus === 'checking'" aria-hidden="true" class="h-3 w-3 shrink-0 animate-spin motion-reduce:animate-none" />
        <template v-if="urlStatus">{{ t(`clone.${urlStatus}`) }}</template>
      </p>
      <label for="clone-directory" class="mt-3 block text-[11px] text-muted-foreground">{{
        t("clone.directory")
      }}</label>
      <div class="mt-1 flex gap-2">
        <input
          id="clone-directory"
          v-model="dir"
          @focus="parentFieldFocused = true"
          @input="directoryError = ''"
          :disabled="busy || choosingDirectory"
          :aria-describedby="directoryError ? 'clone-directory-error' : undefined"
          class="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm font-mono"
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          :disabled="busy"
          :aria-disabled="busy || choosingDirectory"
          :aria-busy="choosingDirectory"
          @click="browse"
        >
          <LoaderCircle v-if="choosingDirectory" aria-hidden="true" class="h-3 w-3 animate-spin motion-reduce:animate-none" />
          {{ t("clone.browse") }}
        </Button>
      </div>
      <p v-if="directoryError" id="clone-directory-error" role="alert" class="mt-1 break-words text-xs text-destructive">
        {{ directoryError }}
      </p>
      <label for="clone-folder-name" class="mt-3 block text-[11px] text-muted-foreground">{{
        t("clone.folderName")
      }}</label>
      <input
        id="clone-folder-name"
        v-model="folderName"
        :disabled="busy"
        :aria-invalid="invalidFolder"
        aria-describedby="clone-destination"
        class="mt-1 h-8 w-full rounded-md border bg-background px-2 text-sm font-mono"
      />
      <p
        id="clone-destination"
        :title="destination || undefined"
        class="mt-2 h-8 select-text overflow-y-auto break-all text-[11px] leading-4"
        :class="invalidFolder ? 'text-destructive' : 'text-muted-foreground'"
      >
        <template v-if="destination">{{ t("clone.destination", { path: destination }) }}</template>
        <template v-else-if="invalidFolder">{{ t("clone.invalidFolderName") }}</template>
      </p>
      <div class="mt-3 flex items-center gap-2 text-xs">
        <label class="flex items-center gap-2">
          <input v-model="shallow" type="checkbox" :disabled="busy" /> {{ t("clone.shallow") }}
        </label>
        <input
          v-model.number="depth"
          type="number"
          min="1"
          :max="maxCloneDepth"
          :required="shallow"
          class="h-6 w-28 rounded border bg-background px-1"
          :disabled="!shallow || busy"
          :aria-label="t('clone.depth')"
          :aria-invalid="invalidDepth"
          :aria-describedby="invalidDepth ? 'clone-depth-error' : undefined"
        />
      </div>
      <p v-if="invalidDepth" id="clone-depth-error" class="mt-1 text-xs text-destructive">
        {{ t("clone.invalidDepth") }}
      </p>
      <label class="mt-1 flex items-center gap-2 text-xs">
        <input v-model="openAfter" type="checkbox" :disabled="busy" /> {{ t("clone.openAfter") }}
      </label>
      <label class="mt-1 flex items-center gap-2 text-xs">
        <input v-model="recursive" data-recursive type="checkbox" :disabled="busy" /> {{ t("modules.recursive") }}
      </label>
      <p
        v-if="error"
        role="alert"
        class="mt-3 max-h-28 overflow-auto break-words text-xs text-destructive"
      >
        {{ error }}
      </p>
      <p v-if="busy" role="status" class="mt-3 text-xs text-muted-foreground">
        {{ t(cancelling ? "clone.cancelling" : "clone.running") }}
      </p>
      <div v-if="busy && !cancelling && activeJob?.percent != null" class="mt-1 text-xs">
        <span>{{ activeJob.message }} {{ activeJob.percent }}%</span>
        <progress
          class="block h-1.5 w-full accent-primary"
          :value="activeJob.percent"
          max="100"
          :aria-label="activeJob.message || t('clone.running')"
        />
      </div>
      <div class="mt-4 flex justify-end gap-2">
        <Button
          data-clone-cancel
          type="button"
          variant="ghost"
          size="sm"
          :disabled="cancelling"
          @click="cancel"
          >{{ t("clone.cancel") }}</Button
        >
        <Button type="submit" size="sm" :disabled="!canSubmit">{{
          t("clone.start")
        }}</Button>
      </div>
    </form>
  </div>
</template>
