import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { defineComponent, reactive, type Component } from "vue";
import DialogHost from "./DialogHost.vue";
import { closeDialog, openDialog, useDialogStack } from "@/composables/useDialog";
import RewordDialog from "@/features/merge/RewordDialog.vue";
import SquashDialog from "@/features/merge/SquashDialog.vue";
import ResetDialog from "@/features/merge/ResetDialog.vue";
import RebaseDialog from "@/features/merge/RebaseDialog.vue";
import MergeDialog from "@/features/merge/MergeDialog.vue";
import InteractiveRebaseEditor from "@/features/merge/InteractiveRebaseEditor.vue";
import PartialChangesDialog from "@/features/merge/PartialChangesDialog.vue";
import ConflictsDialog from "@/features/merge/ConflictsDialog.vue";
import MoveToChangelistDialog from "@/features/commit/MoveToChangelistDialog.vue";
import RollbackChangesDialog from "@/features/commit/RollbackChangesDialog.vue";
import StopTrackingDialog from "@/features/commit/StopTrackingDialog.vue";
import HunkChangelistDialog from "@/features/diff/HunkChangelistDialog.vue";
import CreateTagDialog from "@/features/branches/CreateTagDialog.vue";
import ManageRemotesDialog from "@/features/remotes/ManageRemotesDialog.vue";

const mocks = vi.hoisted(() => ({
  workspace: {} as any,
  rewrite: {} as any,
  branches: {} as any,
  changes: {} as any,
  conflicts: {} as any,
  backend: {
    logCommitDetails: vi.fn(),
    logChangedFiles: vi.fn(),
    resetPreview: vi.fn(),
    remoteList: vi.fn(),
    remoteAdd: vi.fn(),
    tagCreate: vi.fn(),
  },
}));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.workspace }));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => mocks.rewrite }));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => mocks.branches }));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => mocks.changes }));
vi.mock("@/stores/conflictsStore", () => ({ useConflictsStore: () => mocks.conflicts }));
vi.mock("@/stores/settingsStore", () => ({
  useSettingsStore: () => ({ settings: { git: { fetchOnAddRemote: false } } }),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks.backend }));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn() }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

enableAutoUnmount(afterEach);
const file = {
  path: "draft.txt",
  origPath: null,
  kind: "modified",
  indexStatus: ".",
  worktreeStatus: "M",
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.workspace = reactive({
    repoPath: "A",
    repoId: "A",
    isRepo: true,
    navigationToken: () => 1,
    branch: { head: "feature" },
  });
  mocks.rewrite = reactive({
    busy: false,
    refreshOpState: vi.fn().mockResolvedValue(true),
    loadInteractivePlan: vi.fn().mockResolvedValue({
      items: [
        { sha: "aaaa", action: "reword", message: "draft", subject: "subject", author: "QA" },
      ],
    }),
  });
  mocks.branches = reactive({
    refresh: vi.fn().mockResolvedValue(undefined),
    refs: { local: [{ name: "main", isHead: false }], remote: [] },
    remotes: [],
  });
  mocks.changes = reactive({
    changed: [file],
    staged: [],
    unstaged: [file],
    unversioned: [],
    changelists: { lists: [{ id: "default", name: "Changes", active: true }] },
  });
  mocks.conflicts = reactive({
    busy: false,
    loading: false,
    entries: [],
    selected: [],
    refresh: vi.fn().mockResolvedValue(true),
  });
  mocks.backend.logCommitDetails.mockResolvedValue({ subject: "draft", body: "body" });
  mocks.backend.logChangedFiles.mockResolvedValue([file]);
  mocks.backend.resetPreview.mockResolvedValue({
    target: "aaaa",
    commitsAffected: 1,
    willDiscardLocal: false,
    dirtyTracked: [],
  });
  mocks.backend.remoteList.mockResolvedValue([]);
});
afterEach(() => {
  while (useDialogStack().value.length) closeDialog(null);
});

const forms: Array<{
  name: string;
  component: Component;
  props: Record<string, unknown>;
  result: false | null;
  busy?: boolean;
}> = [
  { name: "reword", component: RewordDialog, props: { sha: "aaaa" }, result: false, busy: true },
  {
    name: "squash",
    component: SquashDialog,
    props: { shas: ["aaaa", "bbbb"] },
    result: false,
    busy: true,
  },
  { name: "reset", component: ResetDialog, props: { target: "aaaa" }, result: false, busy: true },
  { name: "rebase", component: RebaseDialog, props: {}, result: false, busy: true },
  { name: "merge", component: MergeDialog, props: {}, result: false, busy: true },
  {
    name: "interactive",
    component: InteractiveRebaseEditor,
    props: { fromSha: "aaaa" },
    result: false,
    busy: true,
  },
  {
    name: "partial",
    component: PartialChangesDialog,
    props: { commit: "aaaa", mode: "extract", initialPaths: ["draft.txt"] },
    result: false,
    busy: true,
  },
  { name: "conflicts", component: ConflictsDialog, props: {}, result: false, busy: true },
  {
    name: "move-files",
    component: MoveToChangelistDialog,
    props: { initialPaths: ["draft.txt"] },
    result: null,
  },
  {
    name: "rollback",
    component: RollbackChangesDialog,
    props: { initialPaths: ["draft.txt"] },
    result: null,
  },
  { name: "stop-tracking", component: StopTrackingDialog, props: { count: 1 }, result: null },
  {
    name: "hunk",
    component: HunkChangelistDialog,
    props: {
      path: "draft.txt",
      block: 1,
      lists: [{ id: "default", name: "Changes", active: true }],
    },
    result: null,
  },
  { name: "tag", component: CreateTagDialog, props: { target: "aaaa" }, result: false },
  { name: "remotes", component: ManageRemotesDialog, props: {}, result: false },
];
const parent = defineComponent({ template: '<div role="dialog"><button>Parent</button></div>' });
async function openForm(form: (typeof forms)[number]) {
  mount(DialogHost, { attachTo: document.body });
  void openDialog(parent);
  await flushPromises();
  const answer = openDialog(form.component, form.props);
  await flushPromises();
  const panel = document.querySelector<HTMLElement>(
    `[data-dialog-host="${useDialogStack().value.at(-1)!.id}"]`,
  )!;
  const field = panel.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    'textarea:not(:disabled), input:not(:disabled):not([type="checkbox"]):not([type="radio"])',
  );
  if (field) {
    field.value = "draft-中文";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  await flushPromises();
  const target = field ?? panel.querySelector<HTMLElement>("button")!;
  return { panel, target, answer, field };
}
function escape(kind: string) {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
    isComposing: kind === "composing",
    repeat: kind === "repeat",
  });
  if (kind === "229") Object.defineProperty(event, "keyCode", { value: 229 });
  if (kind === "prevented") event.preventDefault();
  return event;
}
for (const form of forms) {
  it.each(["composing", "229", "prevented", "repeat"])(
    `${form.name} keeps draft and selection for %s Escape`,
    async (kind) => {
      const { panel, target, field } = await openForm(form);
      const ids = useDialogStack().value.map((item) => item.id);
      const selected = Array.from(
        panel.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
      ).map((item) => item.checked);
      target.dispatchEvent(escape(kind));
      await flushPromises();
      expect(useDialogStack().value.map((item) => item.id)).toEqual(ids);
      expect(panel.isConnected).toBe(true);
      if (field) expect(field.value).toBe("draft-中文");
      expect(
        Array.from(panel.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).map(
          (item) => item.checked,
        ),
      ).toEqual(selected);
    },
  );
  it(`${form.name} closes only itself on ordinary Escape with its existing result`, async () => {
    const { target, answer } = await openForm(form);
    const parentId = useDialogStack().value[0]!.id;
    target.dispatchEvent(escape("normal"));
    await flushPromises();
    expect(await answer).toBe(form.result);
    expect(useDialogStack().value.map((item) => item.id)).toEqual([parentId]);
  });
  it(`${form.name} keeps its explicit Cancel or Close button`, async () => {
    const { panel, answer } = await openForm(form);
    const button = Array.from(panel.querySelectorAll<HTMLButtonElement>("button")).find((item) =>
      ["common.cancel", "common.close", "Close"].includes(item.textContent!.trim()),
    )!;
    expect(button).toBeDefined();
    button.click();
    await flushPromises();
    expect(await answer).toBe(form.result);
    expect(useDialogStack().value).toHaveLength(1);
  });
  if (form.busy)
    it(`${form.name} retains write protection and permits dismissal after it ends`, async () => {
      const { target, answer } = await openForm(form);
      mocks.rewrite.busy = true;
      await flushPromises();
      target.dispatchEvent(escape("normal"));
      await flushPromises();
      expect(useDialogStack().value).toHaveLength(2);
      mocks.rewrite.busy = false;
      await flushPromises();
      target.dispatchEvent(escape("normal"));
      await flushPromises();
      expect(await answer).toBe(form.result);
      expect(useDialogStack().value).toHaveLength(1);
    });
}

for (const name of ["tag", "remotes"]) {
  it(`${name} consumes Escape while saving and permits retry or cancellation after failure`, async () => {
    const form = forms.find((item) => item.name === name)!;
    let reject!: (reason: Error) => void;
    const write = name === "tag" ? mocks.backend.tagCreate : mocks.backend.remoteAdd;
    write.mockReturnValueOnce(
      new Promise((_resolve, no) => {
        reject = no;
      }),
    );
    const { panel, target, answer } = await openForm(form);
    if (name === "remotes") {
      const url = panel.querySelector<HTMLInputElement>('input[placeholder="https://…"]')!;
      url.value = "https://example.invalid/repo.git";
      url.dispatchEvent(new Event("input", { bubbles: true }));
      await flushPromises();
    }
    const label = name === "tag" ? "tagDialog.create" : "+";
    const submit = Array.from(panel.querySelectorAll<HTMLButtonElement>("button")).find(
      (item) => item.textContent!.trim() === label,
    )!;
    submit.click();
    await flushPromises();
    expect(write).toHaveBeenCalledOnce();
    target.dispatchEvent(escape("normal"));
    await flushPromises();
    expect(useDialogStack().value).toHaveLength(2);
    reject(new Error("fixture write failed"));
    await flushPromises();
    expect(panel.querySelector('[role="alert"]')?.textContent).toContain("fixture write failed");
    target.dispatchEvent(escape("normal"));
    await flushPromises();
    expect(await answer).toBe(false);
    expect(useDialogStack().value).toHaveLength(1);
  });
}
