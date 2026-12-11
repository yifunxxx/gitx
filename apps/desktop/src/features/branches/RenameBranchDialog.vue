<script setup lang="ts">
import GlassMaterial from "@/components/glass/GlassMaterial.vue";
import { computed, ref, useId } from "vue";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import { closeDialog } from "@/composables/useDialog";

const props = defineProps<{ oldName: string; hasUpstream: boolean }>();
const { t } = useI18n();
const id = useId();
const titleId = `${id}-title`;
const inputId = `${id}-name`;
const descriptionId = `${id}-description`;
const newName = ref(props.oldName);
const unsetUpstream = ref(props.hasUpstream);

const invalid = computed(() => {
  const n = newName.value.trim();
  if (!n || n === props.oldName) return t("branchDialog.enterDifferentName");
  return null;
});

function ok() {
  if (invalid.value) return;
  closeDialog({ newName: newName.value.trim(), unsetUpstream: unsetUpstream.value });
}

function onEnter(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat) return;
  event.preventDefault();
  event.stopPropagation();
  ok();
}
</script>

<template>
  <div class="fixed inset-0 z-[50] flex items-center justify-center bg-black/40 p-4">
    <div data-gitx-glass="dialog" class="max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-lg border bg-popover p-4 shadow-lg"
      role="dialog" aria-modal="true" :aria-labelledby="titleId">
      <GlassMaterial kind="dialog" />
      <h2 :id="titleId" class="text-sm font-semibold">{{ t("branchDialog.renameTitle") }}</h2>
      <p :id="descriptionId" class="mt-1 break-all text-[11px] text-muted-foreground">{{ t("branchDialog.renameHint", { name: props.oldName }) }}</p>
      <label :for="inputId" class="mt-3 block text-xs">{{ t("branchDialog.newName") }}</label>
      <input
        :id="inputId"
        v-model="newName"
        class="mt-1 h-8 w-full rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        :aria-describedby="descriptionId"
        autofocus
        @keydown.enter="onEnter"
      />
      <label v-if="props.hasUpstream" class="mt-3 flex items-center gap-2 text-xs">
        <input v-model="unsetUpstream" type="checkbox" /> {{ t("branchDialog.unsetUpstream") }}
      </label>
      <div class="mt-4 flex justify-end gap-2">
        <Button variant="ghost" size="sm" @click="closeDialog(null)">{{ t("common.cancel") }}</Button>
        <Button size="sm" :disabled="!!invalid" @click="ok">{{ t("branchDialog.rename") }}</Button>
      </div>
    </div>
  </div>
</template>
