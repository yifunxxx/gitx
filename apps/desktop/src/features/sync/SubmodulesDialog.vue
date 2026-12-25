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

import { submoduleFeedback } from "@/lib/submoduleFeedback";
const url = ref("");
const target = ref("");
const paths = ref<string[]>([]);
async function run(action: "list" | "init" | "add" | "update" = "list", modulePath = "") {
  if (!current() || !path || busy.value) return;
  busy.value = true;
  error.value = message.value = "";
  const backend = getBackend();
  try {
    if (action === "update") {
      const feedback = submoduleFeedback(
        await backend.submoduleUpdate({ path, policy: "always", changedPaths: null }),
      );
      message.value = [feedback.title, feedback.description].filter(Boolean).join(" · ");
    } else if (action === "add" || action === "init") {
      const operation =
        action === "add"
          ? ({ action, target: target.value.trim(), url: url.value.trim() } as const)
          : ({ action, target: modulePath } as const);
      await backend.manageSubmodules({ path, operation });
      message.value =
        t(action === "add" ? "modules.added" : "modules.registered") + " · " + operation.target;
      if (action === "add") url.value = target.value = "";
    }
    if (current())
      paths.value = await backend.manageSubmodules({ path, operation: { action: "list" } });
  } catch (e) {
    error.value = formatErrorMessage(e);
  } finally {
    busy.value = false;
    if (current() && (action === "update" || action === "add")) void changes.refresh();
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
        <h2 id="tools-title" class="text-sm font-semibold">{{ t("modules.title") }}</h2>
        <Button size="xs" variant="outline" :disabled="busy" @click="run()">{{
          t("modules.refresh")
        }}</Button>
      </div>
      <div class="truncate font-mono text-muted-foreground" :title="path || ''">{{ path }}</div>
      <fieldset :disabled="busy" class="min-w-0 space-y-3">
        <p class="text-muted-foreground">{{ t("modules.hint") }}</p>
        <form class="grid gap-2" @submit.prevent="run('add')">
          <input
            v-model="url"
            required
            autofocus
            class="h-8 rounded border bg-background px-2"
            :aria-label="t('modules.url')"
            :placeholder="t('modules.url')"
          />
          <input
            v-model="target"
            required
            class="h-8 rounded border bg-background px-2"
            :aria-label="t('modules.path')"
            :placeholder="t('modules.path')"
          />
          <Button
            type="submit"
            size="sm"
            class="justify-self-end"
            :disabled="!url.trim() || !target.trim()"
            >{{ t("modules.add") }}</Button
          >
        </form>
        <div class="max-h-52 overflow-auto rounded border p-2">
          <p v-if="!paths.length && !busy && !error">{{ t("modules.empty") }}</p>
          <div
            class="flex items-center justify-between gap-2 py-1"
            v-for="item in paths"
            :key="item"
          >
            <code class="break-all">{{ item }}</code>
            <Button variant="outline" size="xs" @click="run('init', item)">{{
              t("modules.init")
            }}</Button>
          </div>
        </div>
        <Button size="sm" variant="outline" :disabled="!paths.length" @click="run('update')">{{
          t("modules.update")
        }}</Button>
      </fieldset>
      <div v-if="busy || message" role="status" class="break-words">
        {{ busy ? t("modules.loading") : message }}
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
          t("modules.close")
        }}</Button>
      </div>
    </section>
  </div>
</template>
