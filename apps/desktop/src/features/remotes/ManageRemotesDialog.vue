<script setup lang="ts">
import GlassMaterial from "@/components/glass/GlassMaterial.vue";
import { useI18n } from "vue-i18n";
import { handleDialogEscape } from "@/lib/dialogKeyboard";
import { computed, onBeforeUnmount, onMounted, ref, useId } from "vue";
import { Button } from "@/components/ui/button";
import { closeDialog, openDialog, useDialogStack, useDialogState } from "@/composables/useDialog";
import { useRepositoryAction } from "@/composables/useRepositoryAction";
import { getBackend } from "@/lib/backend";
import type { RemoteInfo } from "@/lib/backend";
import { useBranchesStore } from "@/stores/branchesStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { toast } from "@/composables/useToast";
import ConfirmDialog from "@/components/common/ConfirmDialog.vue";
import { formatErrorMessage } from "@/lib/errors";

const { t } = useI18n();
const remotes = ref<RemoteInfo[]>([]);
const name = ref("");
const url = ref("");
const fetchAfter = ref(true);
const editing = ref<(RemoteInfo & { originalName: string }) | null>(null);
const phase = ref<"load" | "preview" | "confirm" | "write" | "fetch" | null>(null);
const ready = ref(false);
const error = ref<string | null>(null);
const refreshFailed = ref(false);
const fetchFailures = ref(new Map<string, string>());
const branches = useBranchesStore();
const dialog = useDialogState();
const stack = useDialogStack();
const dialogId = dialog.value?.id;
const titleId = `remotes-${useId()}`;
let confirmationId: number | undefined;
let disposed = false;
function closeConfirmation() {
  if (confirmationId !== undefined) closeDialog(false, confirmationId);
  confirmationId = undefined;
}
const source = useRepositoryAction(() => {
  closeConfirmation();
  closeDialog(false, dialogId);
})();
const alive = () =>
  !disposed && source.current() && stack.value.some((item) => item.id === dialogId);
const current = () => alive() && dialog.value?.id === dialogId;
const busy = computed(() => phase.value !== null);
const canMutate = computed(() => current() && ready.value && !busy.value);
const canAdd = computed(
  () => canMutate.value && !editing.value && !!name.value.trim() && !!url.value.trim(),
);
const canSave = computed(
  () => canMutate.value && !!editing.value?.name.trim() && !!editing.value?.fetchUrl.trim(),
);

function dismiss() {
  if (current() && phase.value !== "write" && phase.value !== "fetch") closeDialog(false, dialogId);
}
onBeforeUnmount(() => {
  disposed = true;
  closeConfirmation();
});

async function readRemotes() {
  const result = await getBackend().remoteList({ path: source.path! });
  if (!alive()) return;
  remotes.value = result.map((remote) => ({ ...remote }));
  for (const failed of fetchFailures.value.keys()) {
    if (!result.some((remote) => remote.name === failed)) fetchFailures.value.delete(failed);
  }
  ready.value = true;
}

async function refreshViews() {
  const results = await Promise.allSettled([readRemotes(), branches.refresh()]);
  if (!alive()) return;
  const failed = results.find((result) => result.status === "rejected");
  if (failed?.status === "rejected") throw failed.reason;
  if (branches.error) throw new Error(branches.error);
}

async function load() {
  if (!current() || busy.value) return;
  const afterWrite = refreshFailed.value;
  phase.value = "load";
  error.value = null;
  try {
    if (afterWrite) await refreshViews();
    else await readRemotes();
    if (alive()) refreshFailed.value = false;
  } catch (reason) {
    if (alive()) {
      error.value = afterWrite
        ? t("remoteManager.refreshFailed", {
            success: t("remoteManager.changesApplied"),
            error: formatErrorMessage(reason),
          })
        : t("remoteManager.loadFailed", { error: formatErrorMessage(reason) });
    }
  } finally {
    phase.value = null;
  }
}

async function refreshAfterWrite(success: string) {
  ready.value = false;
  try {
    await refreshViews();
  } catch (reason) {
    if (!alive()) return;
    refreshFailed.value = true;
    error.value = t("remoteManager.refreshFailed", { success, error: formatErrorMessage(reason) });
  }
}

async function write<T>(action: () => Promise<T>, success: string, finish?: (result: T) => void) {
  if (!canMutate.value) return;
  phase.value = "write";
  error.value = null;
  refreshFailed.value = false;
  try {
    const result = await action();
    if (!alive()) return;
    finish?.(result);
    toast({ title: success });
    // The write is committed already. A failed read must not invite repeating it.
    await refreshAfterWrite(success);
  } catch (reason) {
    if (!alive()) return;
    error.value = formatErrorMessage(reason);
  } finally {
    phase.value = null;
  }
}

async function add() {
  if (!canAdd.value) return;
  const args = {
    path: source.path!,
    name: name.value.trim(),
    url: url.value.trim(),
    fetchAfter: fetchAfter.value,
  };
  await write(
    () => getBackend().remoteAdd(args),
    t("remoteManager.added", { name: args.name }),
    (fetchError) => {
      if (fetchError) fetchFailures.value.set(args.name, fetchError);
      name.value = "";
      url.value = "";
    },
  );
}

async function retryFetch(remote: RemoteInfo) {
  if (!canMutate.value || editing.value || !fetchFailures.value.has(remote.name)) return;
  phase.value = "fetch";
  error.value = null;
  try {
    await getBackend().fetchRun({
      path: source.path!,
      remote: remote.name,
      prune: true,
      background: false,
    });
    if (!alive()) return;
    fetchFailures.value.delete(remote.name);
    await refreshAfterWrite(t("remoteManager.fetched", { name: remote.name }));
  } catch (reason) {
    if (alive()) fetchFailures.value.set(remote.name, formatErrorMessage(reason));
  } finally {
    phase.value = null;
  }
}

function startEdit(remote: RemoteInfo) {
  if (!canMutate.value || editing.value) return;
  editing.value = { ...remote, originalName: remote.name };
  error.value = null;
}

async function saveEdit() {
  if (!canSave.value || !editing.value) return;
  const draft = editing.value;
  const args = {
    path: source.path!,
    name: draft.originalName,
    newName: draft.name.trim(),
    url: draft.fetchUrl.trim(),
    pushUrl: draft.pushUrl,
  };
  await write(
    () => getBackend().remoteEdit(args),
    t("remoteManager.saved", { name: args.newName }),
    () => {
      const failure = fetchFailures.value.get(args.name);
      if (failure !== undefined && args.name !== args.newName) {
        fetchFailures.value.delete(args.name);
        fetchFailures.value.set(args.newName, failure);
      }
      editing.value = null;
    },
  );
}

async function remove(remote: RemoteInfo) {
  if (!canMutate.value || editing.value) return;
  const args = { path: source.path!, name: remote.name };
  phase.value = "preview";
  error.value = null;
  try {
    const preview = await getBackend().remoteRemovePreview(args);
    if (!current()) return;
    phase.value = "confirm";
    const answer = openDialog<boolean>(ConfirmDialog, {
      title: t("remoteManager.removeTitle", { name: args.name }),
      message: t("remoteManager.removeMessage", { count: preview.trackingCount }),
      confirmLabel: t("remoteManager.remove"),
      destructive: true,
    });
    confirmationId = dialog.value?.id;
    const ok = await answer;
    confirmationId = undefined;
    if (!ok || !current()) return;
    phase.value = null;
    await write(
      () => getBackend().remoteRemove(args),
      t("remoteManager.removed", { name: args.name }),
    );
  } catch (reason) {
    if (alive()) error.value = formatErrorMessage(reason);
  } finally {
    phase.value = null;
  }
}

fetchAfter.value = useSettingsStore().settings?.git?.fetchOnAddRemote ?? true;
onMounted(load);
</script>

<template>
  <div
    class="fixed inset-0 z-[50] flex items-center justify-center bg-black/40 p-4"
    @keydown.esc="handleDialogEscape($event, dismiss)"
  >
    <div
      data-gitx-glass="dialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      :aria-busy="busy"
      class="flex max-h-[80vh] w-full max-w-xl flex-col rounded-lg border bg-popover p-4 shadow-lg"
    >
      <GlassMaterial kind="dialog" />
      <div class="flex items-center">
        <h2 :id="titleId" class="text-sm font-semibold">{{ t("remoteManager.title") }}</h2>
        <div class="flex-1" />
        <Button
          size="xs"
          variant="ghost"
          :disabled="phase === 'write' || phase === 'fetch'"
          @click="dismiss()"
          >{{ t("common.close") }}</Button
        >
      </div>

      <p v-if="busy" role="status" class="mt-2 text-xs text-muted-foreground">
        {{
          phase === "load"
            ? t("remoteManager.loading")
            : phase === "fetch"
              ? t("remoteManager.fetching")
              : phase === "write"
                ? t("remoteManager.saving")
                : phase === "confirm"
                  ? t("remoteManager.confirming")
                  : t("remoteManager.checking")
        }}
      </p>
      <div v-if="error" role="alert" class="mt-2 text-xs text-destructive">
        {{ error }}
        <Button
          v-if="!ready || refreshFailed"
          size="xs"
          variant="outline"
          :disabled="busy"
          @click="load"
          >{{ t("common.retry") }}</Button
        >
      </div>
      <p v-if="ready && !remotes.length" class="mt-3 text-xs text-muted-foreground">
        {{ t("remoteManager.empty") }}
      </p>

      <div class="mt-3 min-h-0 flex-1 overflow-auto">
        <table class="w-full text-left text-xs">
          <thead class="text-muted-foreground">
            <tr>
              <th class="py-1 font-medium">{{ t("remoteManager.name") }}</th>
              <th class="py-1 font-medium">URL</th>
              <th class="py-1" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in remotes" :key="r.name" class="border-t">
              <td class="py-1.5 pr-2 align-top">
                <input
                  v-if="editing?.originalName === r.name"
                  v-model="editing.name"
                  :aria-label="t('remoteManager.remoteName')"
                  :disabled="busy"
                  class="h-7 w-24 rounded border bg-background px-1"
                />
                <span v-else>{{ r.name }}</span>
              </td>
              <td class="py-1.5 pr-2 align-top">
                <input
                  v-if="editing?.originalName === r.name"
                  v-model="editing.fetchUrl"
                  :aria-label="t('remoteManager.remoteUrl')"
                  :disabled="busy"
                  class="h-7 w-full rounded border bg-background px-1 font-mono"
                />
                <span v-else class="font-mono break-all">{{ r.fetchUrl }}</span>
                <div v-if="fetchFailures.has(r.name)" role="alert" class="mt-1 text-destructive">
                  {{
                    t("remoteManager.initialFetchError", {
                      name: r.name,
                      error: fetchFailures.get(r.name),
                    })
                  }}
                  <Button
                    size="xs"
                    variant="outline"
                    :disabled="!canMutate || !!editing"
                    @click="retryFetch(r)"
                    >{{ t("remoteManager.retryFetch") }}</Button
                  >
                </div>
              </td>
              <td class="py-1.5 whitespace-nowrap text-right">
                <template v-if="editing?.originalName === r.name">
                  <Button size="xs" :disabled="!canSave" @click="saveEdit">{{
                    t("remoteManager.save")
                  }}</Button>
                  <Button size="xs" variant="ghost" :disabled="busy" @click="editing = null">{{
                    t("common.cancel")
                  }}</Button>
                </template>
                <Button
                  v-else
                  size="xs"
                  variant="ghost"
                  :disabled="!canMutate || !!editing"
                  @click="startEdit(r)"
                  >{{ t("remoteManager.edit") }}</Button
                >
                <Button
                  size="xs"
                  variant="ghost"
                  class="text-destructive"
                  :aria-label="t('remoteManager.removeLabel', { name: r.name })"
                  :disabled="!canMutate || !!editing"
                  @click="remove(r)"
                  >−</Button
                >
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="mt-3 border-t pt-3">
        <div class="text-[11px] font-medium text-muted-foreground">
          {{ t("remoteManager.add") }}
        </div>
        <div class="mt-2 flex gap-2">
          <input
            v-model="name"
            :disabled="busy || !!editing || !ready"
            :aria-label="t('remoteManager.newName')"
            class="h-8 w-28 rounded-md border bg-background px-2 text-sm"
            placeholder="origin"
          />
          <input
            v-model="url"
            :disabled="busy || !!editing || !ready"
            :aria-label="t('remoteManager.newUrl')"
            class="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm font-mono"
            placeholder="https://…"
          />
          <Button
            size="sm"
            :disabled="!canAdd"
            :aria-label="t('remoteManager.addLabel')"
            @click="add"
            >+</Button
          >
        </div>
        <label class="mt-2 flex items-center gap-2 text-xs">
          <input v-model="fetchAfter" :disabled="busy || !!editing || !ready" type="checkbox" />
          {{ t("remoteManager.fetchAfter") }}
        </label>
      </div>
    </div>
  </div>
</template>
