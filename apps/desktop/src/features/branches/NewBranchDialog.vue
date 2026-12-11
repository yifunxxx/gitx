<script setup lang="ts">
import GlassMaterial from "@/components/glass/GlassMaterial.vue";
import { computed, ref, useId } from "vue";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import { closeDialog } from "@/composables/useDialog";

const props = defineProps<{ startPoint: string }>();
const { t } = useI18n();
const id = useId();
const titleId = `${id}-title`;
const inputId = `${id}-name`;
const sourceId = `${id}-source`;
const errorId = `${id}-error`;
const name = ref("");
const checkout = ref(true);
const force = ref(false);

const invalid = computed(() => {
  const n = name.value.trim();
  if (!n) return t("branchDialog.enterName");
  if (/[\s~^:?*\[\\]/.test(n) || n.startsWith("-") || n.endsWith(".lock") || n.includes("..")) {
    return t("branchDialog.invalidName");
  }
  return null;
});
const showInvalid = computed(() => !!invalid.value && !!name.value);

function ok() {
  if (invalid.value) return;
  closeDialog({ name: name.value.trim(), checkout: checkout.value, force: force.value });
}

function onEnter(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat) return;
  event.preventDefault();
  event.stopPropagation();
  ok();
}
</script>

<template>
  <div
    class="fixed inset-0 z-[50] flex items-center justify-center bg-black/40 p-4"
  >
    <div
      data-gitx-glass="dialog"
      class="max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-lg border bg-popover p-4 shadow-lg"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
    >
      <GlassMaterial kind="dialog" />
      <h2 :id="titleId" class="text-sm font-semibold">{{ t("branchDialog.createTitle") }}</h2>
      <p :id="sourceId" class="mt-1 break-all text-[11px] text-muted-foreground">{{ t("branchDialog.from", { ref: props.startPoint }) }}</p>
      <label :for="inputId" class="mt-3 block text-xs">{{ t("branchDialog.name") }}</label>
      <input
        :id="inputId"
        v-model="name"
        class="mt-1 h-8 w-full rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        placeholder="feature/…"
        :aria-invalid="showInvalid"
        :aria-describedby="showInvalid ? `${sourceId} ${errorId}` : sourceId"
        autofocus
        @keydown.enter="onEnter"
      />
      <p v-if="showInvalid" :id="errorId" role="status" class="mt-1 text-[11px] text-destructive">{{ invalid }}</p>
      <label class="mt-3 flex items-center gap-2 text-xs">
        <input v-model="checkout" type="checkbox" /> {{ t("branchDialog.checkout") }}
      </label>
      <label class="mt-1 flex items-center gap-2 text-xs">
        <input v-model="force" type="checkbox" /> {{ t("branchDialog.overwrite") }}
      </label>
      <div class="mt-4 flex justify-end gap-2">
        <Button variant="ghost" size="sm" @click="closeDialog(null)">{{ t("common.cancel") }}</Button>
        <Button size="sm" :disabled="!!invalid" @click="ok">{{ t("branchDialog.create") }}</Button>
      </div>
    </div>
  </div>
</template>
