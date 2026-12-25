<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { getBackend } from "@/lib/backend";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useChangesStore } from "@/stores/changesStore";
import { closeDialog, useDialogState } from "@/composables/useDialog";
import { formatErrorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
const { t } = useI18n();
const ws = useWorkspaceStore();
const changes = useChangesStore();
const id = useDialogState().value?.id;
const path = ws.repoPath;
const repoId = ws.repoId;
const navigation = ws.navigationToken();
let alive = true;
const current = () =>
  alive &&
  ws.isRepo &&
  ws.repoPath === path &&
  ws.repoId === repoId &&
  ws.navigationToken() === navigation;
const busy = ref(false);
const error = ref("");
const message = ref("");
function close() {
  if (!busy.value) closeDialog(null, id);
}
watch(current, (ok) => {
  if (!ok) closeDialog(null, id);
});
onBeforeUnmount(() => {
  alive = false;
});

import type { LfsReq } from "@/lib/backend";
import { confirmDialog } from "@/composables/useConfirm";
const version = ref("");
const pattern = ref("");
const remote = ref("");
const remotes = ref<string[]>([]);
const report = ref("");
const tabs = ["rules", "status", "files"] as const;
type Report = (typeof tabs)[number];
const tab = ref<Report>("rules");
const actions = ["fetch", "pull", "push"] as const;
async function run(op?: LfsReq["operation"], section: Report = tab.value) {
  if (!path || busy.value || !current()) return;
  const invoke = (operation: LfsReq["operation"]) => getBackend().gitLfs({ path, operation });
  busy.value = true;
  message.value = error.value = "";
  try {
    if (op) {
      if (
        op.action === "push" &&
        (!(await confirmDialog({
          title: t("lfs.push"),
          message: t("lfs.confirm", { remote: op.remote }),
          confirmLabel: t("lfs.push"),
        })) ||
          !current())
      )
        return;
      const result = await invoke(op);
      if (!current()) return;
      message.value =
        t("lfs.done") +
        " · " +
        t("lfs." + op.action) +
        (result ? " · " + result.slice(0, 500) : "");
      if (op.action === "track" || op.action === "untrack") section = "rules";
    }
    tab.value = section;
    report.value = "";
    if (!op) {
      version.value = "";
      version.value = await invoke({ action: "version" });
      if (!current()) return;
      remotes.value = (await invoke({ action: "remotes" })).split(/\r?\n/).filter(Boolean);
      if (!remotes.value.includes(remote.value))
        remote.value = remotes.value.find((s) => s === "origin") ?? remotes.value[0] ?? "";
    }
    if (current()) report.value = await invoke({ action: section });
  } catch (e) {
    error.value = (version.value ? "" : t("lfs.missing") + " ") + formatErrorMessage(e);
  } finally {
    busy.value = false;
    if (op && current() && ["track", "untrack", "pull", "checkout"].includes(op.action))
      void changes.refresh();
  }
}

onMounted(() => run());
</script>
<template>
  <div
    class="fixed inset-0 z-[50] flex items-center justify-center bg-black/40 p-4"
    @keydown.esc.stop="close"
  >
    <section
      class="max-h-[90vh] w-full max-w-xl space-y-3 overflow-auto rounded-lg border bg-popover p-4 text-xs shadow-lg"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tools-title"
      :aria-busy="busy"
    >
      <div class="flex items-center justify-between gap-2">
        <h2 id="tools-title" class="text-sm font-semibold">{{ t("lfs.title") }}</h2>
        <Button size="xs" variant="outline" :disabled="busy" @click="run()">{{
          t("lfs.refresh")
        }}</Button>
      </div>
      <div class="truncate font-mono text-muted-foreground" :title="path || ''">{{ path }}</div>
      <fieldset :disabled="busy" class="min-w-0 space-y-3">
        <p class="text-muted-foreground">{{ t("lfs.hint") }}</p>
        <template v-if="version">
          <div class="flex items-center justify-between gap-2">
            <code class="min-w-0 truncate" :title="version">{{ version }}</code>
            <Button variant="outline" size="xs" @click="run({ action: 'install' })">{{
              t("lfs.install")
            }}</Button>
          </div>
          <div class="flex gap-2">
            <input
              v-model="pattern"
              class="h-8 min-w-0 flex-1 rounded border bg-background px-2 font-mono"
              :placeholder="t('lfs.pattern')"
              :aria-label="t('lfs.pattern')"
            />
            <Button
              size="sm"
              :disabled="!pattern.trim()"
              @click="run({ action: 'track', pattern: pattern.trim() })"
              >{{ t("lfs.track") }}</Button
            >
            <Button
              size="sm"
              variant="outline"
              :disabled="!pattern.trim()"
              @click="run({ action: 'untrack', pattern: pattern.trim() })"
              >{{ t("lfs.untrack") }}</Button
            >
          </div>
          <p class="text-muted-foreground">{{ t("lfs.note") }}</p>
          <div class="flex flex-wrap gap-1">
            <Button
              v-for="section in tabs"
              :key="section"
              :aria-pressed="tab === section"
              :variant="tab === section ? 'secondary' : 'ghost'"
              size="xs"
              @click="run(undefined, section)"
              >{{ t("lfs." + section) }}</Button
            >
          </div>
          <pre class="max-h-52 min-h-20 overflow-auto rounded border bg-background p-2 text-xs">{{
            report || (busy || error ? "" : t("lfs.empty"))
          }}</pre>
          <div class="flex flex-wrap items-center gap-2">
            <select
              v-model="remote"
              :aria-label="t('lfs.remote')"
              class="h-7 min-w-20 max-w-44 rounded border bg-background px-1"
            >
              <option v-if="!remotes.length" value="">{{ t("lfs.none") }}</option>
              <option v-for="name in remotes" :key="name" :value="name">{{ name }}</option>
            </select>
            <Button
              size="xs"
              variant="outline"
              v-for="action in actions"
              :key="action"
              :disabled="!remote"
              @click="run({ action, remote })"
              >{{ t("lfs." + action) }}</Button
            >
            <Button size="xs" variant="outline" @click="run({ action: 'checkout' })">{{
              t("lfs.checkout")
            }}</Button>
          </div>
        </template>
      </fieldset>
      <div v-if="busy || message" role="status" class="break-words">
        {{ busy ? t("lfs.loading") : message }}
      </div>
      <div
        v-if="error"
        role="alert"
        class="max-h-32 overflow-auto whitespace-pre-wrap break-all text-destructive"
      >
        {{ error }}
      </div>
      <div class="flex justify-end">
        <Button size="sm" variant="outline" :disabled="busy" @click="close">{{
          t("lfs.close")
        }}</Button>
      </div>
    </section>
  </div>
</template>
