<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { List, ListTree, LoaderCircle } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import { toast } from "@/composables/useToast";
import { formatErrorMessage } from "@/lib/errors";
import { useSettingsStore } from "@/stores/settingsStore";

const props = defineProps<{
  preference: "changesListMode" | "logChangedFilesListMode";
  compact?: boolean;
}>();
const { t } = useI18n();
const settings = useSettingsStore();
const saving = ref(false);
const tree = computed(() => (settings.settings?.git?.[props.preference] ?? "tree") === "tree");
const tip = computed(() => {
  if (saving.value) return t("settings.saving");
  return t(tree.value ? "commitTw.listModeToggleTipTree" : "commitTw.listModeToggleTipFlat");
});

async function toggle() {
  if (saving.value) return;
  const key = props.preference;
  const next = tree.value ? "flat" : "tree";
  saving.value = true;
  try {
    await settings.save((current) => ({
      ...current,
      git: { ...current.git, [key]: next },
    }));
  } catch (error) {
    toast({ title: t("settings.saveFailed"), description: formatErrorMessage(error) });
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Tip :text="tip">
    <Button
      variant="ghost"
      size="icon"
      :class="{ 'h-6 w-6': compact }"
      :aria-label="tip"
      :aria-busy="saving"
      :aria-disabled="saving"
      :aria-pressed="tree"
      @click="toggle"
    >
      <LoaderCircle v-if="saving" aria-hidden="true" class="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
      <ListTree v-else-if="tree" class="h-3.5 w-3.5" />
      <List v-else class="h-3.5 w-3.5" />
    </Button>
  </Tip>
</template>
