<script setup lang="ts">
import GlassMaterial from "@/components/glass/GlassMaterial.vue";
import { LoaderCircle } from "@lucide/vue";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import VirtualList from "@/components/common/VirtualList.vue";
import { Button } from "@/components/ui/button";
import { useDialogBranchRefresh } from "@/composables/useDialogBranchRefresh";
import { useBranchesStore } from "@/stores/branchesStore";
import { useRewriteStore } from "@/stores/rewriteStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { useRewriteDialog } from "./useRewriteDialog";

const branches = useBranchesStore();
const rewrite = useRewriteStore();
const workspace = useWorkspaceStore();
const { t } = useI18n();
const { busy, submitting, error, current, loadWhenReady, dismiss, onEscape, showError, submit } = useRewriteDialog();
const refreshBranches = useDialogBranchRefresh(current);
const loading = ref(true);
const loaded = ref(false);

const status = computed(() => {
  if (submitting.value) return t("operations.merge");
  if (busy.value) return t("merge.waitingForOperation");
  return loading.value ? t("merge.loadingBranches") : "";
});

const selected = ref<string[]>([]);
const noFf = ref(false);
const ffOnly = ref(false);
const squash = ref(false);
const noCommit = ref(false);
const noVerify = ref(false);
const allowUnrelated = ref(false);
const message = ref("");
const customMessage = ref(false);

const otherBranches = computed(() => branches.refs?.local.filter((b) => !b.isHead) ?? []);
const head = computed(() => workspace.branch?.head ?? "HEAD");

const preview = computed(() => {
  const opts = ["merge"];
  if (noFf.value) opts.push("--no-ff");
  if (ffOnly.value) opts.push("--ff-only");
  if (squash.value) opts.push("--squash");
  if (noCommit.value) opts.push("--no-commit");
  if (noVerify.value) opts.push("--no-verify");
  if (allowUnrelated.value) opts.push("--allow-unrelated-histories");
  if (customMessage.value && message.value) opts.push("-m", JSON.stringify(message.value));
  else opts.push("--no-edit");
  opts.push(...selected.value);
  return `git ${opts.join(" ")}`;
});

async function load() {
  if (!current() || busy.value) return;
  loading.value = true;
  error.value = null;
  try {
    const refreshed = await refreshBranches();
    if (!current()) return;
    if (!refreshed) throw new Error(branches.error || t("merge.branchLoadFailed"));
    const locals = branches.refs?.local.filter((b) => !b.isHead).map((b) => b.name) ?? [];
    if (locals[0]) selected.value = [locals[0]];
    loaded.value = true;
  } catch (reason) {
    showError(reason);
  } finally {
    loading.value = false;
  }
}
loadWhenReady(load);
const valid = computed(
  () =>
    loaded.value && selected.value.length > 0 && (!customMessage.value || !!message.value.trim()),
);

async function ok() {
  if (!valid.value || loading.value) return;
  await submit(() =>
    rewrite.merge({
      branches: [...selected.value],
      noFf: noFf.value,
      ffOnly: ffOnly.value,
      squash: squash.value,
      message: customMessage.value ? message.value : null,
      noCommit: noCommit.value,
      noVerify: noVerify.value,
      allowUnrelated: allowUnrelated.value,
    }),
  );
}
</script>

<template>
  <div
    data-gitx-glass="dialog"
    class="fixed inset-0 z-[50] flex items-center justify-center bg-black/40 p-4"
    role="dialog"
    aria-modal="true"
    :aria-label="t('merge.mergeTitle')"
    :data-dialog-busy="busy"
    @keydown.esc="onEscape"
  >
    <GlassMaterial kind="dialog" />
    <div
      class="max-h-full w-full max-w-lg overflow-auto rounded-lg border bg-popover p-4 shadow-lg"
    >
      <h2 class="text-sm font-semibold">{{ t("merge.mergeTitle") }}</h2>
      <p class="mt-1 text-xs text-muted-foreground">{{ t("merge.mergeInto", { branch: head }) }}</p>
      <p v-if="error" role="alert" class="mt-2 text-xs text-destructive">{{ error }}</p>
      <div role="status" aria-atomic="true">
        <p v-if="status" :class="submitting ? 'sr-only' : 'mt-2 flex items-center gap-2 text-xs text-muted-foreground'">
          <LoaderCircle v-if="!submitting" class="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          {{ status }}
        </p>
      </div>
      <Button
        v-if="error && !loaded"
        size="sm"
        variant="outline"
        :disabled="loading"
        @click="load"
        >{{ t("empty.retry") }}</Button
      >
      <fieldset :disabled="busy || loading || !loaded">
        <VirtualList
          class="mt-3 rounded border"
          :style="{ height: `${Math.max(1, Math.min(otherBranches.length, 6)) * 30}px` }"
          :items="otherBranches"
          :item-height="30"
          :get-key="(b) => b.name"
        >
          <template #default="{ item: b }">
            <label
              class="flex h-full w-full min-w-0 items-center gap-2 border-b px-2 text-left text-xs last:border-b-0 hover:bg-accent"
            >
              <input v-model="selected" type="checkbox" :value="b.name" />
              <span class="truncate font-mono" :title="b.name">{{ b.name }}</span>
            </label>
          </template>
          <template #footer
            ><div
              v-if="loaded && !branches.refs?.local.some((x) => !x.isHead)"
              class="p-3 text-xs text-muted-foreground"
            >
              {{ t("merge.noOtherBranches") }}
            </div></template
          >
        </VirtualList>
        <div class="mt-3 text-[11px] font-medium text-muted-foreground">
          {{ t("merge.options") }}
        </div>
        <div class="mt-1 grid grid-cols-2 gap-1 text-xs">
          <label class="flex items-center gap-2"
            ><input v-model="noFf" type="checkbox" :disabled="ffOnly || squash" />
            {{ t("merge.noFastForward") }}</label
          >
          <label class="flex items-center gap-2"
            ><input v-model="ffOnly" type="checkbox" :disabled="noFf || squash" />
            {{ t("merge.fastForwardOnly") }}</label
          >
          <label class="flex items-center gap-2"
            ><input v-model="squash" type="checkbox" :disabled="ffOnly || noFf" />
            {{ t("merge.squashChanges") }}</label
          >
          <label class="flex items-center gap-2"
            ><input v-model="noCommit" type="checkbox" /> {{ t("merge.noAutoCommit") }}</label
          >
          <label class="flex items-center gap-2"
            ><input v-model="noVerify" type="checkbox" /> {{ t("merge.skipHooks") }}</label
          >
          <label class="flex items-center gap-2"
            ><input v-model="allowUnrelated" type="checkbox" />
            {{ t("merge.allowUnrelated") }}</label
          >
          <label class="col-span-2 flex items-center gap-2"
            ><input v-model="customMessage" type="checkbox" /> {{ t("merge.customMessage") }}</label
          >
        </div>
        <p v-if="noCommit && !noFf && !squash" class="mt-2 text-xs text-muted-foreground">
          {{ t("merge.noCommitHint") }}
        </p>
        <input
          v-if="customMessage"
          v-model="message"
          class="mt-2 h-8 w-full rounded-md border bg-background px-2 text-sm"
          :placeholder="t('merge.commitMessage')"
          :aria-label="t('merge.commitMessage')"
        />
      </fieldset>
      <div class="mt-3 rounded bg-muted px-2 py-1 font-mono text-[11px]">{{ preview }}</div>
      <div class="mt-4 flex justify-end gap-2">
        <Button variant="ghost" size="sm" :disabled="busy" @click="dismiss">{{
          t("common.cancel")
        }}</Button>
        <Button size="sm" :disabled="!valid || loading || busy" @click="ok">
          <LoaderCircle v-if="submitting" class="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          {{ t(submitting ? "operations.merge" : "merge.mergeTitle") }}
        </Button>
      </div>
    </div>
  </div>
</template>
