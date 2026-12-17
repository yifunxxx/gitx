<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { ChevronDown, ChevronRight, Clock3, Folder, X } from "@lucide/vue";
import ContextMenuSurface from "@/components/common/ContextMenuSurface.vue";
import { useRepositoryAction } from "@/composables/useRepositoryAction";
import { useBranchesStore } from "@/stores/branchesStore";
import { getBackend, type FsEntry, type LogCommit, type LogFilters, type LogUsers } from "@/lib/backend";
import { formatErrorMessage } from "@/lib/errors";
import { authorToken, branchArguments, dateBound, dateInput, presets, rememberQuery, splitValues } from "./logFilterValues";

const props = defineProps<{ filters: LogFilters; commits: readonly LogCommit[] }>();
const emit = defineEmits<{ change: [filters: Partial<LogFilters>]; restore: [filters: LogFilters] }>();
const { t } = useI18n();
const branches = useBranchesStore();
type Filter = "branch" | "user" | "date" | "paths";
type Popup = Filter | "recent";
type Editor = "branches" | "authors" | "date" | "paths" | "tree";
const popup = ref<Popup | null>(null);
const editor = ref<Editor | null>(null);
const group = ref<"local" | "remote" | null>(null);
const anchor = shallowRef<HTMLElement>();
const point = ref({ x: 0, y: 0 });
const recent = shallowRef<LogFilters[]>([]);
const branchTerms = shallowRef<{ key: string; values: string[] }>();
const draft = ref("");
const search = ref("");
const selected = ref<string[]>([]);
const start = ref("");
const end = ref("");
const editorError = ref("");
const usersError = ref("");
const users = shallowRef<LogUsers>();
const fetchingUsers = ref(false);
let usersAt = 0;
const dirs = ref(new Map<string, FsEntry[]>());
const expanded = ref(new Set<string>());
const loadingDirs = ref(new Set<string>());
const capture = useRepositoryAction(() => {
  close();
  users.value = undefined;
  usersAt = 0;
  usersError.value = "";
  fetchingUsers.value = false;
  recent.value = [];
  branchTerms.value = undefined;
});
let treeVersion = 0;
function close() {
  popup.value = null;
  editor.value = null;
  treeVersion++;
}
watch(() => props.filters, (value) => {
  if (props.filters.revisions?.join("\0") !== branchTerms.value?.key) branchTerms.value = undefined;
  recent.value = rememberQuery(recent.value, value);
});
const refs = computed(() => [...(branches.refs?.local ?? []), ...(branches.refs?.remote ?? [])]
  .filter((branch) => !branch.fullName.endsWith("/HEAD")));
const revisions = computed(() => props.filters.revisions ?? []);
const branchValues = computed(() => branchTerms.value?.values ?? revisions.value);
const refLabel = (value: string) => value.replace(/^refs\/heads\//, "").replace(/^refs\/remotes\//, "");
const authors = computed(() => props.filters.authors ?? []);
const paths = computed(() => props.filters.paths ?? []);
const ownToken = computed(() => users.value?.email ? `<${users.value.email}>` : "");
function dateLabel(value: LogFilters) {
  const preset = presets.find(([, since]) => since === value.since && !value.until);
  return preset ? t(`log.${preset[0]}`) : [dateInput(value.since) || value.since, dateInput(value.until) || value.until].filter(Boolean).join(" – ");
}
const labels = computed<Record<Filter, string>>(() => ({
  branch: branchValues.value.map(refLabel).join(", "),
  user: authors.value.map((value) => value === ownToken.value ? t("log.filterMe") : value).join(", "),
  date: dateLabel(props.filters),
  paths: paths.value.join(", "),
}));
const root = ref<HTMLElement | null>(null);
const branchSearch = ref<HTMLInputElement | null>(null);
const controls = [
  ["branch", "branchFilter"], ["user", "userFilter"], ["date", "dateFilter"], ["paths", "pathFilter"],
] as const;
function clear(kind: Filter) {
  const button = root.value?.parentElement?.querySelector<HTMLElement>(`[data-log-filter-trigger="${kind}"]`);
  button?.focus({ preventScroll: true });
  if (kind === "branch") emit("change", { revisions: [] });
  if (kind === "user") emit("change", { authors: [] });
  if (kind === "date") emit("change", { since: null, until: null });
  if (kind === "paths") emit("change", { paths: [] });
}
async function open(kind: Popup, event: MouseEvent) {
  event.stopPropagation();
  if (popup.value === kind) return close();
  if (!(event.currentTarget instanceof HTMLElement)) return;
  anchor.value = event.currentTarget;
  const rect = anchor.value.getBoundingClientRect();
  point.value = { x: rect.left, y: rect.bottom + 3 };
  popup.value = kind;
  editor.value = null;
  group.value = null;
  draft.value = "";
  if (kind === "branch") {
    if (capture().current()) void branches.refresh();
    await nextTick();
    if (popup.value === kind) branchSearch.value?.focus({ preventScroll: true });
  }
  if (kind === "user") void fetchUsers();
}
async function fetchUsers() {
  const source = capture();
  if (!source.current() || fetchingUsers.value || Date.now() - usersAt < 300000) return;
  fetchingUsers.value = true;
  usersError.value = "";
  try {
    const result = await getBackend().logUsers(source.path!);
    if (source.current()) {
      users.value = result;
      usersAt = Date.now();
    }
  } catch (error) {
    if (source.current()) usersError.value = formatErrorMessage(error);
  } finally {
    if (source.current()) fetchingUsers.value = false;
  }
}
function apply(change: Partial<LogFilters>) {
  close();
  emit("change", change);
}
function applyBranches(values: string[]) {
  try {
    const args = branchArguments([...new Set(values)], refs.value);
    branchTerms.value = { key: args.join("\0"), values };
    apply({ revisions: args });
  } catch {
    editorError.value = t("log.invalidBranchFilter");
  }
}
const people = computed(() => {
  const seen = new Map<string, string>();
  for (const user of [...props.commits.map((c) => c.authorEmail ? `${c.author} <${c.authorEmail}>` : c.author), ...(users.value?.identities ?? [])]) {
    const token = authorToken(user).toLocaleLowerCase();
    if (token && !seen.has(token)) seen.set(token, user);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
});
const matchingRefs = computed(() => {
  const needle = draft.value.trim().toLocaleLowerCase();
  return refs.value.filter((branch) => branch.name.toLocaleLowerCase().includes(needle));
});
const displayLimit = ref(200);
const options = computed(() => {
  const entries = editor.value === "branches" ? ["HEAD", ...refs.value.map((r) => r.fullName)] : people.value;
  const names = new Map([...entries, ...selected.value].filter((value) => value !== ownToken.value).reverse().map((value) => [editor.value === "authors" ? authorToken(value) : value, value]));
  return [...names.values()].filter((value) => value.toLocaleLowerCase().includes(search.value.toLocaleLowerCase()));
});
watch(search, () => { displayLimit.value = 200; });
function toggle(value: string) {
  selected.value = selected.value.includes(value) ? selected.value.filter((item) => item !== value) : [...selected.value, value];
}
async function edit(kind: Editor) {
  editorError.value = "";
  editor.value = kind;
  displayLimit.value = 200;
  search.value = "";
  draft.value = kind === "paths" ? paths.value.join("\n") : "";
  selected.value = kind === "branches" ? [...branchValues.value] : kind === "authors" ? [...authors.value] : [...paths.value];
  if (kind === "date") {
    start.value = dateInput(props.filters.since);
    end.value = dateInput(props.filters.until);
  }
  if (kind === "tree") {
    dirs.value.clear();
    loadingDirs.value.clear();
    expanded.value.clear();
    expanded.value.add("");
    void loadDir("");
  }
  await nextTick();
  document.getElementById("gitx-log-filter-editor")?.querySelector<HTMLElement>("input, textarea, button")?.focus({ preventScroll: true });
}
function save() {
  if (editor.value === "branches") applyBranches([...selected.value, ...splitValues(draft.value)]);
  if (editor.value === "authors") apply({ authors: [...new Set([...selected.value, ...splitValues(draft.value)].map(authorToken))] });
  if (editor.value === "date") {
    if (start.value && end.value && start.value > end.value) {
      editorError.value = t("log.invalidDateRange");
      return;
    }
    apply({ since: dateBound(start.value, false), until: dateBound(end.value, true) });
  }
  if (editor.value === "paths" || editor.value === "tree") {
    const values = editor.value === "paths" ? [...new Set(draft.value.split(/\r?\n/).filter((value) => value.trim()))] : selected.value;
    if (values.some((value) => /^(?:[/\\]|[a-z]:)/i.test(value) || value.split(/[\\/]/).includes(".."))) {
      editorError.value = t("log.invalidPaths");
      return;
    }
    apply({ paths: values.map((value) => value.replaceAll("\\", "/")) });
  }
}
async function loadDir(dir: string) {
  const source = capture();
  const version = treeVersion;
  if (!source.current() || dirs.value.has(dir) || loadingDirs.value.has(dir)) return;
  const current = () => source.current() && treeVersion === version && editor.value === "tree";
  loadingDirs.value.add(dir);
  try {
    const entries = await getBackend().fsReadDir({ folderPath: source.path!, dir, showHidden: true, showIgnored: false });
    if (current()) dirs.value.set(dir, entries);
  } catch (error) {
    if (current()) editorError.value = formatErrorMessage(error);
  } finally {
    if (current()) loadingDirs.value.delete(dir);
  }
}
function toggleDir(path: string) {
  if (expanded.value.delete(path)) return;
  expanded.value.add(path);
  void loadDir(path);
}
const treeRows = computed(() => {
  const rows: { entry: FsEntry; level: number }[] = [];
  function walk(dir: string, level: number) {
    for (const entry of dirs.value.get(dir) ?? []) {
      rows.push({ entry, level });
      if (entry.kind === "directory" && expanded.value.has(entry.path)) walk(entry.path, level + 1);
    }
  }
  walk("", 0);
  return rows;
});
function recentChoices<T>(extract: (item: LogFilters) => T, nonEmpty: (item: T) => boolean) {
  const distinct = new Map<string, T>();
  for (const query of recent.value) {
    const value = extract(query);
    if (nonEmpty(value)) distinct.set(JSON.stringify(value), value);
  }
  return [...distinct.values()];
}
const recentBranches = computed(() => recentChoices((item) => item.revisions ?? [], (item) => !!item.length));
const recentUsers = computed(() => recentChoices((item) => item.authors ?? [], (item) => !!item.length));
const recentDates = computed(() => recentChoices(({ since, until }) => ({ since, until }), (item) => !!(item.since || item.until)));
const recentPaths = computed(() => recentChoices((item) => item.paths ?? [], (item) => !!item.length));
function describe(item: LogFilters) {
  return [item.text, item.revisions?.map(refLabel).join(", "), item.authors?.join(", "), dateLabel(item), item.paths?.join(", ")].filter(Boolean).join(" · ");
}
</script>

<template>
  <span v-for="[kind, label] in controls" :key="kind" class="filter-control" :class="{ active: labels[kind] }">
    <button type="button" :data-log-filter-trigger="kind" aria-haspopup="dialog" :aria-expanded="popup === kind" :title="labels[kind] || t(`log.${label}`)" @click="open(kind, $event)">
      {{ t(`log.${label}`) }}<template v-if="labels[kind]">: <span class="filter-value">{{ labels[kind] }}</span></template><ChevronDown v-else class="size-3 opacity-60" />
    </button>
    <button v-if="labels[kind]" type="button" class="filter-clear" :aria-label="t('log.clearNamedFilter', { filter: t(`log.${label}`) })" @click.stop="clear(kind)"><X class="size-3" /></button>
  </span>
  <button ref="root" type="button" class="filter-recent" aria-haspopup="menu" :aria-expanded="popup === 'recent'" :title="t('log.recentFilters')" :aria-label="t('log.recentFilters')" @click="open('recent', $event)"><Clock3 class="size-3.5" /></button>

  <ContextMenuSurface :open="!!popup" :anchor-x="point.x" :anchor-y="point.y" :width="editor ? 420 : 290"
    :min-width-class="editor ? 'w-[min(420px,calc(100vw-20px))]' : 'w-[min(290px,calc(100vw-20px))]'"
    :estimated-height="editor ? 450 : 300" :role="editor || popup === 'branch' ? 'dialog' : 'menu'" :label="t('log.filterOptions')"
    :resolve-return-focus="() => anchor ?? null" @close="close">
    <form v-if="editor" id="gitx-log-filter-editor" class="grid gap-2 px-2 py-1 text-xs" @submit.prevent="save">
      <strong>{{ t(`log.filterEdit_${editor}`) }}</strong>
      <template v-if="editor === 'branches' || editor === 'authors'">
        <input v-model="search" class="field" :placeholder="t('log.filterSearch')" :aria-label="t('log.filterSearch')" />
        <div class="option-list">
          <label v-if="editor === 'authors'" class="option"><input type="checkbox" :disabled="!ownToken" :checked="selected.includes(ownToken)" @change="toggle(ownToken)" /> {{ t('log.filterMe') }}</label>
          <label v-for="value in options.slice(0, displayLimit)" :key="value" class="option">
            <input type="checkbox" :checked="selected.includes(editor === 'authors' ? authorToken(value) : value)" @change="toggle(editor === 'authors' ? authorToken(value) : value)" /> {{ editor === 'branches' ? refLabel(value) : value }}
          </label>
          <button v-if="options.length > displayLimit" type="button" class="menu-row" @click="displayLimit += 200">{{ t('log.filterShowMore') }}</button>
        </div>
        <p v-if="editor === 'authors' && fetchingUsers" role="status">{{ t('log.filterLoadingUsers') }}</p>
        <p v-if="editor === 'authors' && usersError" role="alert">{{ usersError }} <button type="button" class="underline" @click="fetchUsers">{{ t('log.retryLoadMore') }}</button></p>
        <label>{{ t(editor === 'branches' ? 'log.branchSyntax' : 'log.userSyntax') }}<input v-model="draft" class="field mt-1 w-full" :placeholder="t(editor === 'branches' ? 'log.branchPlaceholder' : 'log.userPlaceholder')" /></label>
      </template>
      <template v-else-if="editor === 'date'">
        <label>{{ t('log.filterAfter') }}<input v-model="start" class="field ml-2" name="after" type="date" /></label>
        <label>{{ t('log.filterBefore') }}<input v-model="end" class="field ml-2" name="before" type="date" /></label>
      </template>
      <label v-else-if="editor === 'paths'">{{ t('log.pathsSyntax') }}<textarea v-model="draft" class="field mt-1 w-full" rows="5" :placeholder="t('log.pathsPlaceholder')" /></label>
      <div v-else class="option-list">
        <p v-if="loadingDirs.size" role="status">{{ t('log.filterLoadingPaths') }}</p>
        <div v-for="{ entry, level } in treeRows" :key="entry.path" class="option" :style="{ paddingInlineStart: `${Math.min(level, 14) * 12}px` }">
          <button v-if="entry.kind === 'directory'" type="button" :aria-label="entry.name" :aria-expanded="expanded.has(entry.path)" @click="toggleDir(entry.path)"><component :is="expanded.has(entry.path) ? ChevronDown : ChevronRight" class="size-3.5" /></button>
          <span v-else class="w-3.5" />
          <label class="flex min-w-0 items-center gap-1.5"><input type="checkbox" :checked="selected.includes(entry.path)" @change="toggle(entry.path)" /><Folder v-if="entry.kind === 'directory'" class="size-3.5 shrink-0" /> <span class="truncate" :title="entry.path">{{ entry.name }}</span></label>
        </div>
      </div>
      <p v-if="editorError" role="alert" class="text-destructive">{{ editorError }}</p>
      <div class="flex justify-end gap-2"><button type="button" class="action" @click="close">{{ t('common.cancel') }}</button><button type="submit" class="action primary">{{ t('common.apply') }}</button></div>
    </form>
    <template v-else-if="popup === 'branch'">
      <div class="grid gap-1 px-1 text-xs">
        <input ref="branchSearch" v-model="draft" class="field" :placeholder="t('branches.search')" :aria-label="t('branches.search')" />
        <button class="menu-row" type="button" @click="edit('branches')">{{ t('log.filterSelect') }}</button>
        <button v-if="!draft || 'head'.includes(draft.toLowerCase())" class="menu-row" type="button" @click="applyBranches(['HEAD'])">{{ t('log.filterHead') }}</button>
        <template v-if="!draft">
          <span v-if="refs.some((r) => r.isFavorite)" class="menu-caption">{{ t('log.filterFavorites') }}</span>
          <button v-for="r in refs.filter((r) => r.isFavorite)" :key="`favorite-${r.fullName}`" type="button" class="menu-row" @click="applyBranches([r.fullName])">★ {{ r.name }}</button>
          <span v-if="recentBranches.length" class="menu-caption">{{ t('log.filterRecent') }}</span>
          <button v-for="value in recentBranches" :key="value.join('\0')" type="button" class="menu-row" @click="apply({ revisions: value })">{{ value.map(refLabel).join(', ') }}</button>
        </template>
        <template v-for="kind in (['local', 'remote'] as const)" :key="kind">
          <button v-if="!draft && refs.some((r) => r.kind === `${kind}Branch`)" type="button" class="menu-row group-row" :aria-expanded="group === kind" @click="group = group === kind ? null : kind" @keydown.right.prevent="group = kind">{{ t(`branches.${kind}`) }} <ChevronRight class="size-3" /></button>
          <template v-if="draft || group === kind">
            <button v-for="r in matchingRefs.filter((r) => r.kind === `${kind}Branch`)" :key="r.fullName" type="button" class="menu-row pl-4" @click="applyBranches([r.fullName])">{{ r.isHead ? '✓ ' : '' }}{{ r.name }}</button>
          </template>
        </template>
      </div>
    </template>
    <template v-else-if="popup === 'user'">
      <button type="button" role="menuitem" class="menu-row" @click="edit('authors')">{{ t('log.filterSelect') }}</button>
      <button type="button" role="menuitem" class="menu-row" :disabled="!ownToken" @click="apply({ authors: [ownToken] })">{{ t('log.filterMe') }}</button>
      <span v-if="recentUsers.length" class="menu-caption">{{ t('log.filterRecent') }}</span>
      <button v-for="value in recentUsers" :key="value.join('\0')" type="button" role="menuitem" class="menu-row" @click="apply({ authors: value })">{{ value.join(', ') }}</button>
      <button v-for="person in people.slice(0, 30)" :key="person" type="button" role="menuitem" class="menu-row" @click="apply({ authors: [authorToken(person)] })">{{ person }}</button>
    </template>
    <template v-else-if="popup === 'date'">
      <button v-for="value in recentDates.filter((value) => !presets.some(([, period]) => period === value.since && !value.until))" :key="JSON.stringify(value)" type="button" role="menuitem" class="menu-row" @click="apply(value)">{{ dateLabel(value) }}</button>
      <button v-for="[label, since] in presets" :key="since" type="button" role="menuitemcheckbox" class="menu-row" :aria-checked="filters.since === since && !filters.until" @click="apply({ since, until: null })">{{ t(`log.${label}`) }}</button>
      <button type="button" role="menuitem" class="menu-row" @click="edit('date')">{{ t('log.filterSelect') }}</button>
    </template>
    <template v-else-if="popup === 'paths'">
      <button type="button" role="menuitem" class="menu-row" @click="edit('paths')">{{ t('log.filterSelect') }}</button>
      <button type="button" role="menuitem" class="menu-row" @click="edit('tree')">{{ t('log.filterSelectTree') }}</button>
      <span v-if="recentPaths.length" class="menu-caption">{{ t('log.filterRecent') }}</span>
      <button v-for="value in recentPaths" :key="value.join('\0')" type="button" role="menuitem" class="menu-row" @click="apply({ paths: value })">{{ value.join(', ') }}</button>
      <button v-if="paths.length" type="button" role="menuitem" class="menu-row" @click="apply({ paths: [] })">{{ t('log.filterAll') }}</button>
    </template>
    <template v-else-if="popup === 'recent'">
      <span v-if="!recent.length" class="menu-caption">{{ t('log.noRecentFilters') }}</span>
      <button v-for="item in recent" :key="JSON.stringify(item)" type="button" role="menuitem" class="menu-row" :title="describe(item)" @click="close(); emit('restore', item)">{{ describe(item) }}</button>
    </template>
  </ContextMenuSurface>
</template>

<style scoped>
.filter-control, .filter-recent { display: inline-flex; align-items: center; flex: none; height: 24px; border-radius: 5px; }
.filter-control > button { display: inline-flex; align-items: center; height: 100%; gap: 2px; padding-inline: 4px; white-space: nowrap; border-radius: 5px; }
.filter-value { max-width: 7rem; overflow: hidden; text-overflow: ellipsis; }
.filter-control.active, .filter-recent[aria-expanded='true'] { background: var(--menu-active); }
.filter-control > button:hover, .filter-recent:hover, .menu-row:hover:not(:disabled), .option:hover { background: rgb(var(--hover-surface)); }
.filter-recent { justify-content: center; width: 24px; }
.field { min-width: 0; border: 1px solid rgb(var(--border)); border-radius: 5px; background: rgb(var(--background)); padding: 4px 6px; }
.menu-row { display: block; width: 100%; min-height: 25px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; padding: 3px 7px; border-radius: 5px; font-size: 12px; }
.menu-row:disabled { opacity: .45; }
.group-row { display: flex; justify-content: space-between; align-items: center; }
.menu-caption { display: block; padding: 3px 7px; font-size: 11px; color: rgb(var(--muted-foreground)); }
.option-list { max-height: 230px; overflow: auto; }
.option { display: flex; align-items: center; min-height: 22px; gap: 5px; border-radius: 4px; }
.action { border: 1px solid rgb(var(--border)); border-radius: 5px; padding: 3px 9px; }
.action.primary { background: rgb(var(--primary)); color: rgb(var(--primary-foreground)); }
</style>
