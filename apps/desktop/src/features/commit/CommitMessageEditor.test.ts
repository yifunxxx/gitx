import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { reactive } from "vue";
import { EditorView } from "@codemirror/view";
import CommitMessageEditor from "./CommitMessageEditor.vue";

const m = vi.hoisted(() => ({
  commit: {} as any,
  workspace: {} as any,
  rewrite: {} as any,
  toast: vi.fn(),
  openDialog: vi.fn(),
  changes: {} as any,
}));
vi.mock("vue-i18n", () => ({
  useI18n: () => ({
    t: (key: string, values?: { count: number }) => `${key}${values ? ` ${values.count}` : ""}`,
  }),
}));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => m.changes }));
vi.mock("@/composables/useDialog", () => ({ openDialog: m.openDialog }));
vi.mock("@/features/sync/PushDialog.vue", () => ({
  default: { name: "PushDialog", template: "<div />" },
}));
vi.mock("@/stores/commitStore", () => ({ useCommitStore: () => m.commit }));
vi.mock("@/stores/workspaceStore", () => ({
  useWorkspaceStore: () => m.workspace,
}));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => m.rewrite }));
vi.mock("@/stores/logStore", () => ({
  useLogStore: () => ({ commits: [{ sha: "older", subject: "old subject" }] }),
}));
vi.mock("@/composables/useToast", () => ({ toast: m.toast }));
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
let wrapper: ReturnType<typeof mount>;
beforeEach(() => {
  vi.resetAllMocks();
  m.workspace = reactive({
    repoPath: "A",
    repoId: "A",
    isRepo: true,
    navigation: 1,
    navigationToken() {
      return this.navigation;
    },
  });
  m.commit = reactive({
    message: "draft",
    messageHistory: ["previous subject\nprevious body"],
    amend: true,
    amendLoading: false,
    amendError: "",
    committing: false,
    runHooks: true,
    runChecks: vi.fn().mockResolvedValue(undefined),
    commit: vi.fn(),
    setAmend: vi.fn(),
  });
  m.rewrite = reactive({ busy: false, fixupInto: vi.fn() });
  m.changes = reactive({
    stagingMode: false,
    checkedPaths: ["first.txt", "second.txt"],
    staged: [],
    unstaged: [],
    snapshot: null,
  });
  wrapper = mount(CommitMessageEditor, {
    global: {
      stubs: {
        PopoverPortal: { template: "<slot />" },
        Tip: { template: "<div><slot /></div>" },
        Button: { template: "<button><slot /></button>" },
        Select: {
          name: "Select",
          props: ["modelValue", "disabled"],
          emits: ["update:modelValue"],
          template:
            '<select :value="modelValue" :disabled="disabled" @change="$emit(\'update:modelValue\', $event.target.value)"><slot /></select>',
        },
        SelectItem: {
          props: ["value"],
          template: '<option :value="value"><slot /></option>',
        },
        SelectContent: { template: "<slot />" },
        SelectTrigger: { template: "<span />" },
      },
    },
  });
});
afterEach(() => wrapper.unmount());

it("shows the OpenIDEA-style message history menu and restores the selected full message", async () => {
  const trigger = wrapper.get("[data-commit-message-history]");
  expect(trigger.attributes("disabled")).toBeUndefined();
  await trigger.trigger("click");
  await flushPromises();
  const history = wrapper.get("[data-commit-message-history-list]");
  expect(history.text()).toContain("previous subject");
  await history.get("button").trigger("click");
  expect(m.commit.message).toBe("previous subject\nprevious body");
});
const submit = () =>
  wrapper.findAll("button").find((button) => button.text() === "commit.amendCommitAction")!;
const setMessage = (value: string) => {
  const editor = EditorView.findFromDOM(wrapper.get(".cm-editor").element as HTMLElement)!;
  editor.dispatch({
    changes: { from: 0, to: editor.state.doc.length, insert: value },
  });
};

it("submits the message from the CodeMirror Ctrl+Enter shortcut", async () => {
  const editor = EditorView.findFromDOM(wrapper.get(".cm-editor").element as HTMLElement)!;
  editor.contentDOM.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Enter",
      ctrlKey: true,
      bubbles: true,
    }),
  );
  await flushPromises();
  expect(m.commit.commit).toHaveBeenCalledOnce();
});

it("shows change states for only the selected commit files", async () => {
  m.changes.snapshot = {
    files: [
      {
        path: "first.txt",
        origPath: null,
        indexStatus: ".",
        worktreeStatus: "M",
        kind: "modified",
      },
      {
        path: "second.txt",
        origPath: null,
        indexStatus: "?",
        worktreeStatus: "?",
        kind: "untracked",
      },
      {
        path: "ignored.txt",
        origPath: null,
        indexStatus: "!",
        worktreeStatus: "!",
        kind: "ignored",
      },
      {
        path: "unselected.txt",
        origPath: null,
        indexStatus: ".",
        worktreeStatus: "D",
        kind: "deleted",
      },
    ],
  };
  await flushPromises();
  const summary = wrapper.get("[data-commit-message-toolbar] [data-commit-change-summary]");
  expect(summary.attributes("title")).toContain("commit.statusModified 1");
  expect(summary.attributes("title")).toContain("commit.statusAdded 1");
  expect(summary.attributes("title")).not.toContain("commit.statusDeleted");
  expect(summary.attributes("aria-live")).toBe("polite");
});

it("uses staged content for the message status when staging is enabled", async () => {
  m.changes.stagingMode = true;
  m.changes.staged = [{ path: "staged.txt" }];
  m.changes.unstaged = [{ path: "unstaged.txt" }];
  m.changes.checkedPaths = [];
  m.changes.snapshot = {
    files: [
      {
        path: "staged.txt",
        origPath: null,
        indexStatus: "A",
        worktreeStatus: ".",
        kind: "added",
      },
      {
        path: "unstaged.txt",
        origPath: null,
        indexStatus: ".",
        worktreeStatus: "M",
        kind: "modified",
      },
    ],
  };
  await flushPromises();
  const summary = wrapper.get("[data-commit-message-toolbar] [data-commit-change-summary]");
  expect(summary.attributes("title")).toContain("commit.statusAdded 1");
  expect(summary.attributes("title")).not.toContain("commit.statusModified");
});

it("shows loading, blocks submission and target selection, but allows cancel and typing", async () => {
  m.commit.amendLoading = true;
  await flushPromises();
  expect(wrapper.get('[role="status"]').text()).toBe("commit.amendLoading");
  expect(submit().attributes("disabled")).toBeDefined();
  expect(wrapper.get("select").attributes("disabled")).toBeDefined();
  expect(wrapper.get('input[type="checkbox"]').attributes("disabled")).toBeUndefined();
  setMessage("manual input");
  await flushPromises();
  expect(m.commit.message).toBe("manual input");
  await wrapper.get('input[type="checkbox"]').setValue(false);
  expect(m.commit.setAmend).toHaveBeenCalledWith(false);
});

it("shows the loading error with a retry button and blocks submission", async () => {
  m.commit.amendError = "HEAD unavailable";
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toContain("HEAD unavailable");
  expect(submit().attributes("disabled")).toBeDefined();
  await wrapper.get('[role="alert"] button').trigger("click");
  expect(m.commit.setAmend).toHaveBeenCalledWith(true);
});

it.each(["committing", "rewrite"])(
  "locks mode controls during %s but keeps the draft editable",
  async (kind) => {
    if (kind === "committing") m.commit.committing = true;
    else m.rewrite.busy = true;
    await flushPromises();
    for (const control of wrapper.findAll("input, select, button"))
      expect(control.attributes("disabled")).toBeDefined();
    setMessage("next draft");
    await flushPromises();
    expect(m.commit.message).toBe("next draft");
  },
);

it("consumes a commit rejection already reported by the store", async () => {
  m.commit.commit.mockRejectedValue(new Error("hook failed"));
  await submit().trigger("click");
  await flushPromises();
  expect(m.commit.commit).toHaveBeenCalledOnce();
  expect(m.commit.message).toBe("draft");
  expect(m.toast).not.toHaveBeenCalled();
});

it("does not start fixup after navigation during the Amend transition", async () => {
  const pending = deferred<void>();
  m.commit.setAmend.mockReturnValue(pending.promise);
  await wrapper.get("select").setValue("older");
  ++m.workspace.navigation;
  pending.resolve();
  await flushPromises();
  expect(m.rewrite.fixupInto).not.toHaveBeenCalled();
  expect((wrapper.get("select").element as HTMLSelectElement).value).toBe("HEAD");
});

it("prevents duplicate fixup while its transition is pending", async () => {
  const pending = deferred<void>();
  m.commit.setAmend.mockReturnValue(pending.promise);
  await wrapper.get("select").setValue("older");
  wrapper.findComponent({ name: "Select" }).vm.$emit("update:modelValue", "older");
  pending.resolve();
  await flushPromises();
  expect(m.commit.setAmend).toHaveBeenCalledOnce();
  expect(m.rewrite.fixupInto).toHaveBeenCalledExactlyOnceWith("older", false);
});

it.each(["navigate-success", "navigate-failure", "unmount"])(
  "ignores a late fixup result after %s",
  async (kind) => {
    const pending = deferred<any>();
    m.rewrite.fixupInto.mockReturnValue(pending.promise);
    await wrapper.get("select").setValue("older");
    await flushPromises();
    expect(m.rewrite.fixupInto).toHaveBeenCalledOnce();
    if (kind === "unmount") wrapper.unmount();
    else ++m.workspace.navigation;
    if (kind === "navigate-failure") pending.reject(new Error("old failure"));
    else pending.resolve({ outcome: "ok" });
    await flushPromises();
    expect(m.toast).not.toHaveBeenCalled();
  },
);

it.each([null, { outcome: "conflicts" }])(
  "does not announce fixup success for a cancelled or conflicted result",
  async (result) => {
    m.rewrite.fixupInto.mockResolvedValue(result);
    await wrapper.get("select").setValue("older");
    await flushPromises();
    expect(m.toast).not.toHaveBeenCalled();
  },
);

it("opens the Push confirmation only after this repository records a successful commit", async () => {
  const pending = deferred<{ sha: string }>();
  m.commit.commit.mockReturnValue(pending.promise);
  await wrapper.get("[data-commit-push]").trigger("click");
  expect(m.openDialog).not.toHaveBeenCalled();
  expect(wrapper.get("[data-commit-push]").attributes("disabled")).toBeDefined();
  pending.resolve({ sha: "abc123" });
  await vi.waitFor(() => expect(m.openDialog).toHaveBeenCalledOnce());
});

it.each(["no-result", "rejected", "navigated"])(
  "does not push when commit submission %s",
  async (outcome) => {
    const pending = deferred<{ sha: string } | undefined>();
    m.commit.commit.mockReturnValue(pending.promise);
    await wrapper.get("[data-commit-push]").trigger("click");
    if (outcome === "navigated") ++m.workspace.navigation;
    if (outcome === "rejected") pending.reject(new Error("hook failed"));
    else pending.resolve(outcome === "navigated" ? { sha: "abc123" } : undefined);
    await flushPromises();
    expect(m.openDialog).not.toHaveBeenCalled();
  },
);

it("opens the commit options and runs checks without creating a commit", async () => {
  await wrapper.get('button[aria-label="commit.options"]').trigger("click");
  await flushPromises();
  const options = wrapper.get('[aria-label="commit.options"][role="dialog"]');
  await options.get('input[type="datetime-local"]').setValue("2005-04-03T02:01");
  expect(m.commit.authorDate).toBe("2005-04-03T02:01");
  await options.get("button").trigger("click");
  expect(m.commit.runChecks).toHaveBeenCalledOnce();
  expect(m.commit.commit).not.toHaveBeenCalled();
});
