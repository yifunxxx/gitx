<script setup lang="ts">
import { computed, ref, useId } from "vue";
import { useI18n } from "vue-i18n";
import GlassMaterial from "@/components/glass/GlassMaterial.vue";
import { Button } from "@/components/ui/button";
import { closeDialog } from "@/composables/useDialog";

const { t } = useI18n();
const id = useId();
const revision = ref("");
const valid = computed(() => /^[^\s-][^\s]*$/.test(revision.value.trim()));
function submit() {
  if (valid.value) closeDialog(revision.value.trim());
}
</script>

<template>
  <div class="fixed inset-0 z-[50] flex items-center justify-center bg-black/40 p-4">
    <div data-gitx-glass="dialog" role="dialog" aria-modal="true" :aria-labelledby="`${id}-title`"
      class="w-full max-w-md rounded-lg border bg-popover p-4 shadow-lg">
      <GlassMaterial kind="dialog" />
      <h2 :id="`${id}-title`" class="text-sm font-semibold">{{ t('branches.checkoutRevision') }}</h2>
      <p :id="`${id}-warning`" class="mt-1 text-xs text-muted-foreground">{{ t('branches.detachedWarning') }}</p>
      <form class="mt-3" @submit.prevent="submit">
        <label :for="id" class="text-xs">{{ t('branches.revision') }}</label>
        <input :id="id" v-model="revision" :aria-describedby="`${id}-warning`" autofocus
          placeholder="v1.0.0" class="mt-1 h-8 w-full rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          @keydown.enter="($event.isComposing || $event.keyCode === 229 || $event.repeat) && $event.preventDefault()" />
        <div class="mt-4 flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" @click="closeDialog(null)">{{ t('common.cancel') }}</Button>
          <Button type="submit" size="sm" :disabled="!valid">{{ t('branches.checkout') }}</Button>
        </div>
      </form>
    </div>
  </div>
</template>
