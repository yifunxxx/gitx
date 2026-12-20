<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, useId, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Check, ChevronRight, Search, X } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { closeDialog, useDialogStack, useDialogState } from "@/composables/useDialog";
import { useSettingsStore } from "@/stores/settingsStore";
import { getBackend } from "@/lib/backend";
import type { AppSettings } from "@/lib/backend";
import { recordNotification } from "@/composables/useNotifications";
import { formatErrorMessage, formatGitDetectError } from "@/lib/errors";
import {
  SETTINGS_GROUPS,
  SETTINGS_PAGES,
  getByPath,
  setByPath,
  matchField,
  type SettingField,
} from "./schema";
import AccentColorPicker from "./AccentColorPicker.vue";
import KeymapPanel from "./KeymapPanel.vue";
import AboutUpdatesPanel from "./AboutUpdatesPanel.vue";
import { cloneJson } from "@/lib/clone";
import { resolveCommitMessageSettings } from "@/features/commit/commitMessageFormatting";

const settings = useSettingsStore();
const { t } = useI18n();
const dialog = useDialogState();
const stack = useDialogStack();
const dialogId = dialog.value?.id;
const idPrefix = useId();
let disposed = false;
const present = () => !disposed && stack.value.some((entry) => entry.id === dialogId);
const current = () => present() && dialog.value?.id === dialogId;

const search = ref("");
const activePageId = ref("appearance");
function prepareDraft(current: AppSettings): AppSettings {
  const copy = cloneJson(current);
  copy.git = { ...copy.git, commitMessage: resolveCommitMessageSettings(copy.git?.commitMessage) };
  return copy;
}
const draft = reactive(prepareDraft(settings.settings ?? settings.emptySettings()));
const dirty = ref(false);
const saving = ref(false);
const applied = ref(false);
const saveError = ref<string | null>(null);
let revision = 0;
const testingGit = ref(false);
let gitTestRequest = 0;
const gitTestResult = ref<string | null>(null);
const gitTestOk = ref(false);
const preview = settings.beginAppearancePreview(draft);

onBeforeUnmount(() => {
  disposed = true;
  gitTestRequest++;
  preview.end();
});

watch(
  () => settings.settings,
  (s) => {
    if (!s || dirty.value) return;
    Object.assign(draft, prepareDraft(s));
    preview.update(draft);
  },
);

const pages = SETTINGS_PAGES;
const query = computed(() => search.value.trim().toLocaleLowerCase());
const groupLabels = computed(() => new Map(SETTINGS_GROUPS.map((group) => [group.id, t(group.titleKey)])));

const activePage = computed(() => pages.find((p) => p.id === activePageId.value) ?? pages[0]!);

const filteredFields = computed(() => {
  const page = activePage.value;
  if (page.id === "keymap" || page.id === "about") return [];
  if (matchesPage(page)) return page.fields;
  return page.fields.filter((field) => matchField(field, query.value, t));
});

function matchesPage(page: (typeof pages)[number]) {
  const q = query.value;
  return !q || t(page.titleKey).toLocaleLowerCase().includes(q) || page.id.includes(q)
    || groupLabels.value.get(page.group)?.toLocaleLowerCase().includes(q) === true;
}

const pageHits = computed(() => pages.filter((page) =>
  matchesPage(page) || page.fields.some((field) => matchField(field, query.value, t)),
));
const visibleGroups = computed(() => SETTINGS_GROUPS.map((group) => ({
  ...group,
  pages: pageHits.value.filter((page) => page.group === group.id),
})).filter((group) => group.pages.length));
let beforeSearch = "appearance";
watch([query, pageHits], ([value, hits], [oldValue]) => {
  if (!value) {
    if (oldValue) activePageId.value = beforeSearch;
    return;
  }
  if (!oldValue) beforeSearch = activePageId.value;
  if (!hits.some((page) => page.id === activePageId.value) && hits[0]) activePageId.value = hits[0].id;
});

function markDirty() {
  applied.value = false;
  dirty.value = true;
  revision++;
  saveError.value = null;
}

function onFieldChange(field: SettingField, value: unknown) {
  if (!current() || saving.value || fieldDisabled(field)) return;
  setByPath(draft as unknown as Record<string, unknown>, field.path, value);
  markDirty();
  // Live-preview appearance / locale while editing
  if (field.path.startsWith("appearance.") || field.path === "locale") {
    preview.update(draft);
  }
}

const numberErrors = computed(() => {
  const errors: Record<string, string> = {};
  for (const field of pages.flatMap((page) => page.fields)) {
    const control = field.control;
    if (control.kind !== "number") continue;
    const value = fieldValue(field);
    if (typeof value !== "number" || !Number.isFinite(value)
      || (control.min != null && value < control.min)
      || (control.max != null && value > control.max)
      || (control.step != null && (value - (control.min ?? 0)) % control.step !== 0)) {
      errors[field.id] = t("settings.invalidNumber", { min: control.min, max: control.max });
    }
  }
  return errors;
});
const invalid = computed(() => Object.keys(numberErrors.value).length > 0);

watch(() => draft.gitExecutable, () => {
  gitTestRequest++;
  testingGit.value = false;
  gitTestResult.value = null;
}, { flush: "sync" });

function fieldDisabled(field: SettingField) {
  return field.enabledWhenAny?.every((path) => !getByPath(draft, path)) ?? false;
}

function fieldValue(field: SettingField): unknown {
  return getByPath(draft, field.path);
}

function onStringListInput(field: SettingField, raw: string) {
  const list = raw
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  onFieldChange(field, list);
}

async function testGitPath() {
  if (!current() || testingGit.value || saving.value) return;
  const request = ++gitTestRequest;
  const valid = () => present() && request === gitTestRequest;
  testingGit.value = true;
  gitTestResult.value = null;
  gitTestOk.value = false;
  try {
    const path = (draft.gitExecutable || "").trim();
    const result = await getBackend().gitTestExecutable(path);
    if (!valid()) return;
    gitTestOk.value = true;
    gitTestResult.value = `${result.path} (${result.version})`;
  } catch (err) {
    if (!valid()) return;
    gitTestOk.value = false;
    const msg = formatGitDetectError(err, t("settings.gitNotFound"));
    gitTestResult.value = msg;
  } finally {
    if (valid()) testingGit.value = false;
  }
}

async function apply(closeAfter = false) {
  if (!current() || saving.value || invalid.value) return;
  if (!dirty.value) {
    if (closeAfter) closeDialog(true, dialogId);
    return;
  }
  saving.value = true;
  saveError.value = null;
  const submittedRevision = revision;
  try {
    const saved = await settings.save(cloneJson(draft));
    if (!present() || submittedRevision !== revision) return;
    Object.assign(draft, prepareDraft(saved));
    dirty.value = false;
    preview.update(draft);
    if (closeAfter) closeDialog(true, dialogId);
    else if (current()) {
      // A floating toast here would cover Apply and OK on smaller windows.
      applied.value = true;
      recordNotification({ id: crypto.randomUUID(), title: t("settings.applied"), tone: "success" });
    }
  } catch (err) {
    if (present()) saveError.value = formatErrorMessage(err);
  } finally {
    saving.value = false;
  }
}

function cancel() {
  if (!current() || saving.value) return;
  closeDialog(false, dialogId);
}

function onEscape(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return;
  event.preventDefault();
  event.stopPropagation();
  cancel();
}

function onKeymapPatch(overrides: AppSettings["keymapOverrides"]) {
  if (!current() || saving.value) return;
  draft.keymapOverrides = overrides;
  markDirty();
}
</script>

<template>
  <div
    class="fixed inset-0 z-[50] flex items-center justify-center bg-black/40 p-4"
    @keydown.esc="onEscape"
  >
    <div
      class="flex h-[min(720px,90vh)] w-full max-w-[980px] flex-col overflow-hidden rounded-lg border bg-popover shadow-lg"
      role="dialog"
      aria-modal="true"
      :aria-label="t('settings.title')"
      :aria-busy="saving"
    >
      <div data-dialog-titlebar class="flex h-10 shrink-0 items-center gap-3 border-b px-3">
        <h2 class="flex-1 text-sm font-semibold">{{ t("settings.title") }}</h2>
        <button type="button" class="rounded p-1 text-muted-foreground hover:bg-accent"
          :aria-label="t('common.close')" :disabled="saving" @click="cancel">
          <X class="size-4" aria-hidden="true" />
        </button>
      </div>

      <div class="flex min-h-0 flex-1">
        <aside class="flex w-[clamp(136px,25vw,220px)] shrink-0 flex-col border-r bg-muted/30">
          <label class="mx-2 my-2 flex shrink-0 items-center gap-1.5 rounded border border-input bg-background px-2 focus-within:border-ring">
            <Search class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input v-model="search" type="search" class="h-7 w-full min-w-0 bg-transparent text-xs outline-none"
              :placeholder="t('settings.search')" :aria-label="t('settings.search')" />
          </label>
          <nav :aria-label="t('settings.title')" class="min-h-0 flex-1 overflow-auto pb-2 text-xs">
            <section v-for="group in visibleGroups" :key="group.id" :aria-label="t(group.titleKey)" class="mb-2">
              <h3 class="px-2.5 pb-1 pt-0.5 text-[11px] font-semibold text-muted-foreground">{{ t(group.titleKey) }}</h3>
              <button v-for="page in group.pages" :key="page.id" type="button"
                class="flex w-full items-start px-2.5 py-1 pl-5 text-left leading-5 hover:bg-accent focus-visible:outline-1 focus-visible:outline-offset-[-1px] focus-visible:outline-ring"
                :class="activePageId === page.id ? 'bg-selection font-medium text-selection-foreground' : ''"
                :aria-current="activePageId === page.id ? 'page' : undefined"
                @click="activePageId = page.id">
                {{ t(page.titleKey) }}
              </button>
            </section>
          </nav>
        </aside>

        <div :key="activePage.id" class="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto px-4 py-3">
          <div v-if="pageHits.length" class="mb-3 flex min-w-0 items-center gap-1.5 text-xs">
            <span class="truncate text-muted-foreground">{{ groupLabels.get(activePage.group) }}</span>
            <ChevronRight class="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
            <h3 class="truncate font-semibold">{{ t(activePage.titleKey) }}</h3>
          </div>
          <p v-if="!pageHits.length" role="status" class="text-xs text-muted-foreground">{{ t('settings.noMatches') }}</p>

          <KeymapPanel
            v-else-if="activePage.id === 'keymap'"
            :draft="draft"
            :disabled="saving"
            @patch="onKeymapPatch"
          />

          <AboutUpdatesPanel v-else-if="activePage.id === 'about'" :disabled="saving" />

          <fieldset v-else class="min-w-0 space-y-1" :disabled="saving">
            <div
              v-for="field in filteredFields"
              :key="field.id"
              class="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-center gap-3 border-b border-border/40 py-1.5 last:border-0"
            >
              <label :id="`${idPrefix}-${field.id}-label`" :for="`${idPrefix}-${field.id}`" class="text-xs font-medium leading-5">{{ t(field.titleKey) }}</label>

              <div class="flex flex-col gap-1">
                <Select
                  v-if="field.control.kind === 'select'"
                  :model-value="String(fieldValue(field) ?? '')"
                  :disabled="saving"
                  @update:model-value="(v) => onFieldChange(field, String(v ?? ''))"
                >
                  <SelectTrigger :id="`${idPrefix}-${field.id}`" :aria-labelledby="`${idPrefix}-${field.id}-label`">
                    <SelectValue :placeholder="t(field.titleKey)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem
                      v-for="opt in field.control.options"
                      :key="opt.value"
                      :value="opt.value"
                    >
                      {{ t(opt.labelKey) }}
                    </SelectItem>
                  </SelectContent>
                </Select>

                <AccentColorPicker v-else-if="field.control.kind === 'accent'"
                  :id="`${idPrefix}-${field.id}`" :label-id="`${idPrefix}-${field.id}-label`"
                  :model-value="String(fieldValue(field) ?? '')"
                  @update:model-value="onFieldChange(field, $event || null)" />

                <label
                  v-else-if="field.control.kind === 'boolean'"
                  class="flex h-8 items-center gap-2 text-xs"
                >
                  <input
                    type="checkbox"
                    :id="`${idPrefix}-${field.id}`"
                    :aria-labelledby="`${idPrefix}-${field.id}-label`"
                    :checked="Boolean(fieldValue(field))"
                    :disabled="fieldDisabled(field)"
                    @change="
                      onFieldChange(
                        field,
                        ($event.target as HTMLInputElement).checked,
                      )
                    "
                  />
                  {{
                    Boolean(fieldValue(field))
                      ? t("settings.on")
                      : t("settings.off")
                  }}
                </label>

                <input
                  v-else-if="field.control.kind === 'number'"
                  type="number"
                  :id="`${idPrefix}-${field.id}`"
                  :aria-invalid="Boolean(numberErrors[field.id])"
                  :aria-describedby="numberErrors[field.id] ? `${idPrefix}-${field.id}-error` : undefined"
                  class="h-8 rounded-md border bg-background px-2 text-xs"
                  :disabled="fieldDisabled(field)"
                  :min="field.control.min"
                  :max="field.control.max"
                  :step="field.control.step"
                  :value="Number(fieldValue(field) ?? 0)"
                  @input="
                    onFieldChange(
                      field,
                      ($event.target as HTMLInputElement).valueAsNumber,
                    )
                  "
                />

                <div
                  v-else-if="field.control.kind === 'path'"
                  class="flex gap-2"
                >
                  <input
                    type="text"
                    :id="`${idPrefix}-${field.id}`"
                    class="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 font-mono text-xs"
                    :placeholder="t('settings.gitPathPlaceholder')"
                    :value="String(fieldValue(field) ?? '')"
                    @input="
                      onFieldChange(
                        field,
                        ($event.target as HTMLInputElement).value || null,
                      )
                    "
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    :disabled="testingGit"
                    @click="testGitPath"
                  >
                    {{ t("settings.test") }}
                  </Button>
                </div>

                <input
                  v-else-if="field.control.kind === 'stringList'"
                  type="text"
                  :id="`${idPrefix}-${field.id}`"
                  class="h-8 rounded-md border bg-background px-2 text-xs"
                  :placeholder="field.control.placeholder"
                  :value="
                    Array.isArray(fieldValue(field))
                      ? (fieldValue(field) as string[]).join(', ')
                      : ''
                  "
                  @change="
                    onStringListInput(
                      field,
                      ($event.target as HTMLInputElement).value,
                    )
                  "
                />

                <input
                  v-else
                  type="text"
                  :id="`${idPrefix}-${field.id}`"
                  class="h-8 rounded-md border bg-background px-2 text-xs"
                  :placeholder="
                    field.control.kind === 'text'
                      ? field.control.placeholder
                      : undefined
                  "
                  :value="String(fieldValue(field) ?? '')"
                  @input="
                    onFieldChange(
                      field,
                      ($event.target as HTMLInputElement).value,
                    )
                  "
                />

                <p
                  v-if="numberErrors[field.id]"
                  :id="`${idPrefix}-${field.id}-error`"
                  role="alert"
                  class="text-xs text-destructive"
                >{{ numberErrors[field.id] }}</p>

                <p
                  v-if="field.id === 'gitExecutable' && gitTestResult"
                  role="status"
                  class="font-mono text-[10px]"
                  :class="gitTestOk ? 'text-muted-foreground' : 'text-destructive'"
                >
                  {{ gitTestResult }}
                </p>
              </div>
            </div>

          </fieldset>
        </div>
      </div>

      <p v-if="saveError" role="alert" class="px-4 pb-2 text-xs text-destructive">{{ t("settings.saveFailed") }}: {{ saveError }}</p>
      <div class="flex items-center justify-end gap-2 border-t px-4 py-3">
        <span v-if="saving" role="status" class="mr-auto text-xs text-muted-foreground">{{ t("settings.saving") }}</span>
        <span v-else-if="applied" role="status" class="settings-applied mr-auto flex min-w-0 items-center gap-1 text-xs text-accent-ink">
          <Check class="size-4 shrink-0" aria-hidden="true" />
          <span class="truncate">{{ t("settings.applied") }}</span>
        </span>
        <Button variant="ghost" size="sm" :disabled="saving" @click="cancel">
          {{ t("common.cancel") }}
        </Button>
        <Button variant="outline" size="sm" :disabled="!dirty || saving || invalid" @click="apply()">
          {{ t("common.apply") }}
        </Button>
        <Button size="sm" :disabled="saving || invalid" @click="apply(true)">{{ t("common.ok") }}</Button>
      </div>
    </div>
  </div>
</template>
