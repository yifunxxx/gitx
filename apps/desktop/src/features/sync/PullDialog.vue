<script setup lang="ts">
import GlassMaterial from "@/components/glass/GlassMaterial.vue";
import { LoaderCircle } from "@lucide/vue";
import { computed, onMounted, ref } from "vue";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useRepositoryAction } from "@/composables/useRepositoryAction";
import { closeDialog } from "@/composables/useDialog";
import { useDialogBranchRefresh } from "@/composables/useDialogBranchRefresh";
import { useBranchesStore } from "@/stores/branchesStore";
import { useSyncStore } from "@/stores/syncStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { formatErrorMessage } from "@/lib/errors";
import { useI18n } from "vue-i18n";

const branches = useBranchesStore();
const sync = useSyncStore();
const workspace = useWorkspaceStore();
const { t } = useI18n();

const capture = useRepositoryAction();
const source = capture();
const refreshBranches = useDialogBranchRefresh(source.current);
const upstream = workspace.branch?.upstream;
const upstreamSplit = upstream?.indexOf("/") ?? -1;
const remote = ref(upstreamSplit > 0 ? upstream!.slice(0, upstreamSplit) : "origin");
const branch = ref(
  upstreamSplit > 0 ? upstream!.slice(upstreamSplit + 1) : (workspace.branch?.head ?? ""),
);
const initialRemote = remote.value;
const initialBranch = branch.value;
const localUpstream = ref(false);
const loading = ref(true);
const error = ref<string | null>(null);
const repositoryChanged = computed(() => !source.current());
const canPull = computed(
  () =>
    !loading.value &&
    !sync.pulling &&
    !repositoryChanged.value &&
    !error.value &&
    !!remote.value.trim() &&
    !!branch.value.trim(),
);
const rebase = ref(false);
const ffOnly = ref(false);
const noFf = ref(false);
const squash = ref(false);
const noCommit = ref(false);
const noVerify = ref(false);

const preview = computed(() => {
  const opts: string[] = ["pull", "--progress", "--no-edit"];
  if (rebase.value) opts.push("--rebase");
  if (ffOnly.value) opts.push("--ff-only");
  if (noFf.value) opts.push("--no-ff");
  if (squash.value) opts.push("--squash");
  if (noCommit.value) opts.push("--no-commit");
  if (noVerify.value) opts.push("--no-verify");
  opts.push(remote.value, branch.value);
  return `git ${opts.join(" ")}`;
});

function finishLoad(refreshed: boolean) {
  if (!source.current() || !loading.value) return;
  loading.value = false;
  if (!refreshed) {
    error.value = branches.error || t("merge.branchLoadFailed");
    return;
  }
  const head = branches.refs?.local.find((entry) => entry.isHead);
  localUpstream.value = head?.upstreamRemote === ".";
  if (head?.upstreamRemote && head.upstreamBranch) {
    if (remote.value === initialRemote && branch.value === initialBranch) {
      remote.value = head.upstreamRemote;
      branch.value = head.upstreamBranch;
    }
  } else if (!branch.value && head) {
    const tracking = head.upstream;
    const trackingRemote = tracking && branches.remotes
      .map((entry) => entry.name)
      .filter((name) => tracking.startsWith(name + "/"))
      .sort((a, b) => b.length - a.length)[0];
    if (tracking && trackingRemote) {
      remote.value = trackingRemote;
      branch.value = tracking.slice(trackingRemote.length + 1);
    } else {
      branch.value = head.name;
    }
  }
  if (!(localUpstream.value && remote.value === ".") && !branches.remotes.some((r) => r.name === remote.value))
    remote.value = branches.remotes[0]?.name ?? "";
}

async function loadRemotes() {
  if (!source.current()) return;
  loading.value = true;
  error.value = null;
  try {
    finishLoad(await refreshBranches());
  } catch (e) {
    if (source.current() && loading.value) {
      error.value = formatErrorMessage(e);
      loading.value = false;
    }
  }
}
onMounted(loadRemotes);

async function ok() {
  if (!canPull.value) return;
  try {
    await sync.pull({
      remote: remote.value,
      branch: branch.value,
      rebase: rebase.value,
      ffOnly: ffOnly.value,
      noFf: noFf.value,
      squash: squash.value,
      noCommit: noCommit.value,
      noVerify: noVerify.value,
    });
    if (source.current()) closeDialog(true);
  } catch {
    // Error toast from syncStore; keep dialog open.
  }
}
</script>

<template>
  <div class="fixed inset-0 z-[50] flex items-center justify-center bg-black/40 p-4">
    <div
      data-gitx-glass="dialog"
      role="dialog"
      aria-labelledby="pull-title"
      class="w-full max-w-md rounded-lg border bg-popover p-4 shadow-lg"
    >
      <GlassMaterial kind="dialog" />
      <h2 id="pull-title" class="text-sm font-semibold">Pull</h2>
      <p v-if="loading && !repositoryChanged" role="status" class="mt-2 text-xs text-muted-foreground">
        {{ t("common.loading") }}
      </p>
      <p v-else-if="sync.pulling" role="status" class="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
        <LoaderCircle class="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        {{ t("syncUi.pulling") }}
      </p>
      <p v-if="error" role="alert" class="mt-2 text-xs text-destructive">{{ error }}</p>
      <Button v-if="error && !repositoryChanged" size="sm" variant="outline" @click="!loading && loadRemotes()">
        {{ t("empty.retry") }}
      </Button>
      <p v-if="repositoryChanged" role="alert" class="mt-2 text-xs text-destructive">
        {{ t("syncUi.repositoryChanged") }}
      </p>
      <div class="mt-3 grid grid-cols-2 gap-2">
        <label class="text-[11px] text-muted-foreground"
          >{{ t("syncUi.remote") }}
          <Select
            v-model="remote"
            class="mt-1"
            :disabled="loading || sync.pulling || repositoryChanged"
          >
            <SelectTrigger class="mt-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-if="localUpstream" value=".">.</SelectItem>
              <SelectItem v-for="r in branches.remotes" :key="r.name" :value="r.name">
                {{ r.name }}
              </SelectItem>
            </SelectContent>
          </Select>
        </label>
        <label class="text-[11px] text-muted-foreground"
          >{{ t("syncUi.branch") }}
          <input
            v-model="branch"
            :disabled="loading || sync.pulling || repositoryChanged"
            class="mt-1 h-8 w-full rounded-md border bg-background px-2 text-sm"
          />
        </label>
      </div>
      <div class="mt-3 text-[11px] font-medium text-muted-foreground">
        {{ t("syncUi.options") }}
      </div>
      <fieldset :disabled="sync.pulling || repositoryChanged" class="mt-1 grid grid-cols-2 gap-1 text-xs" :aria-label="t('syncUi.options')">
        <label class="flex items-center gap-2"
          ><input v-model="rebase" type="checkbox" :disabled="ffOnly || squash" /> --rebase</label
        >
        <label class="flex items-center gap-2"
          ><input v-model="ffOnly" type="checkbox" :disabled="rebase || noFf" /> --ff-only</label
        >
        <label class="flex items-center gap-2"
          ><input v-model="noFf" type="checkbox" :disabled="ffOnly || squash" /> --no-ff</label
        >
        <label class="flex items-center gap-2"
          ><input v-model="squash" type="checkbox" :disabled="rebase || noFf" /> --squash</label
        >
        <label class="flex items-center gap-2"
          ><input v-model="noCommit" type="checkbox" /> --no-commit</label
        >
        <label class="flex items-center gap-2"
          ><input v-model="noVerify" type="checkbox" /> --no-verify</label
        >
      </fieldset>
      <div class="mt-3 rounded bg-muted px-2 py-1 font-mono text-[11px]">{{ preview }}</div>
      <div class="mt-4 flex justify-end gap-2">
        <Button variant="ghost" size="sm" @click="closeDialog(false)">{{
          t("common.cancel")
        }}</Button>
        <Button size="sm" :disabled="!canPull" @click="ok">Pull</Button>
      </div>
    </div>
  </div>
</template>
