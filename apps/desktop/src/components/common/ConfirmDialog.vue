<script setup lang="ts">
import GlassMaterial from "@/components/glass/GlassMaterial.vue";
import { useId } from "vue";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import { closeDialog } from "@/composables/useDialog";

const props = defineProps<{
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
}>();

const { t } = useI18n();
const titleId = `${useId()}-title`;

function confirm() {
  closeDialog(true);
}
function cancel() {
  closeDialog(false);
}

function onEscape(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat) return;
  event.preventDefault();
  event.stopPropagation();
  cancel();
}
</script>

<template>
  <div
    class="fixed inset-0 z-[50] flex items-center justify-center bg-black/40 p-4 animate-in fade-in duration-100"
    @keydown.esc="onEscape"
  >
    <div
      data-gitx-glass="dialog"
      class="w-full max-w-md rounded-lg border bg-popover p-4 shadow-lg animate-in zoom-in-95 duration-100"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
    >
      <GlassMaterial kind="dialog" />
      <h2 :id="titleId" class="text-sm font-semibold">{{ props.title }}</h2>
      <p
        class="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-sm text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
        role="region"
        tabindex="0"
        :aria-labelledby="titleId"
      >
        {{ props.message }}
      </p>
      <div class="mt-4 flex justify-end gap-2">
        <Button autofocus variant="ghost" size="sm" @click="cancel">{{
          t("common.cancel")
        }}</Button>
        <Button size="sm" :variant="props.destructive ? 'destructive' : 'default'" @click="confirm">
          {{ props.confirmLabel ?? t("common.ok") }}
        </Button>
      </div>
    </div>
  </div>
</template>
