import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { reactive } from "vue";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import CommitMessageEditor from "./CommitMessageEditor.vue";

const m = vi.hoisted(() => ({
  commit: {} as any,
  workspace: {} as any,
  rewrite: {} as any,
  targets: vi.fn(),
  details: vi.fn(),
  logUsers: vi.fn(),
  toast: vi.fn(),
  openDialog: vi.fn(),
  changes: {} as any,
  settings: {} as any,
}));
vi.mock("vue-i18n", () => ({
  useI18n: () => ({
    t: (key: string, values?: { count: number }) => `${key}${values ? ` ${values.count}` : ""}`,
  }),
}));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => m.settings }));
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
vi.mock("@/lib/backend", () => ({ getBackend: () => ({ commitAmendTargets: m.targets, logCommitDetails: m.details, logUsers: m.logUsers }) }));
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
  m.details.mockResolvedValue({ sha: "2".repeat(40), subject: "Latest commit" });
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
    selectEarlierAmend: vi.fn(),
  });
  m.rewrite = reactive({ busy: false });
  m.settings = reactive({ settings: { git: { commitMessage: {} } } });
  m.changes = reactive({
    stagingMode: false,
    checkedPaths: ["first.txt", "second.txt"],
    staged: [],
    unstaged: [],
    snapshot: null,
  });
  wrapper = mount(CommitMessageEditor, {
    attachTo: document.body,
    global: {
      stubs: {
        PopoverPortal: { template: "<slot />" },
        Tip: { template: "<div><slot /></div>" },
        Button: { template: "<button><slot /></button>" },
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
  expect(history.attributes("role")).toBe("menu");
  expect(history.text()).toContain("previous subject ⏎ previous body");
  await history.get("button").trigger("click");
  expect(m.commit.message).toBe("previous subject\nprevious body");
});
it("opens history from the message with Ctrl+M and restores focus after Escape or selection", async () => {
  m.commit.messageHistory = ["most recent", "older subject\n\nolder body"];
  const field = wrapper.get<HTMLElement>(".cm-content");
  field.element.focus();
  const open = async () => {
    await field.trigger("keydown", { key: "m", ctrlKey: true });
    await flushPromises();
    return wrapper.get('[role="menu"]');
  };
  let menu = await open();
  let items = menu.findAll('[role="menuitem"]');
  expect(document.activeElement).toBe(items[0]!.element);
  await items[0]!.trigger("keydown", { key: "ArrowDown" });
  expect(document.activeElement).toBe(items[1]!.element);
  await items[1]!.trigger("keydown", { key: "Escape" });
  await flushPromises();
  expect(wrapper.find('[role="menu"]').exists()).toBe(false);
  expect(document.activeElement).toBe(field.element);
  expect(m.commit.message).toBe("draft");

  menu = await open();
  items = menu.findAll('[role="menuitem"]');
  await items[0]!.trigger("keydown", { key: "End" });
  expect(document.activeElement).toBe(items[1]!.element);
  await items[1]!.trigger("click");
  await flushPromises();
  expect(m.commit.message).toBe("older subject\n\nolder body");
  expect(document.activeElement).toBe(field.element);
});

it("cannot restore a stale history row after changing repositories", async () => {
  await wrapper.get("[data-commit-message-history]").trigger("click");
  await flushPromises();
  const row = wrapper.get('[role="menuitem"]');
  m.workspace.navigation++;
  await row.trigger("click");
  await flushPromises();
  expect(m.commit.message).toBe("draft");
  expect(wrapper.find('[role="menu"]').exists()).toBe(false);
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

it("shows loading, blocks submission, but allows replacing or cancelling the target and typing", async () => {
  m.commit.amendLoading = true;
  await flushPromises();
  expect(wrapper.get('[role="status"]').text()).toBe("commit.amendLoading");
  expect(submit().attributes("disabled")).toBeDefined();
  expect(wrapper.get("[data-amend-target-trigger]").attributes("disabled")).toBeUndefined();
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

const previous = {
  target: { oid: "1".repeat(40), expectedHead: { oid: "2".repeat(40), symbolicRef: "refs/heads/main" }, useStaged: false },
  subject: "Earlier commit",
  message: "Earlier commit\n\nFull message",
};
const openAmend = () => wrapper.get("[data-amend-target-trigger]").trigger("click");

it("searches the anchored commit list and selecting an earlier commit does not write", async () => {
  m.targets.mockResolvedValue([previous, { ...previous, target: { ...previous.target, oid: "3".repeat(40) }, subject: "Other" }]);
  await openAmend();
  await flushPromises();
  expect(m.targets).toHaveBeenCalledExactlyOnceWith({ path: "A" });
  const popup = wrapper.get("[data-amend-target-list]");
  await popup.get("input").setValue("earlier");
  expect(popup.text()).not.toContain("Other");
  await popup.findAll('[role="option"]').find((option) => option.text() === previous.subject)!.trigger("click");
  expect(m.commit.selectEarlierAmend).toHaveBeenCalledExactlyOnceWith(previous);
  expect(m.commit.commit).not.toHaveBeenCalled();
  expect(wrapper.find("[data-amend-target-list]").exists()).toBe(false);
});

it("highlights matches and chooses the active option by keyboard, including HEAD", async () => {
  m.targets.mockResolvedValue([previous]);
  await openAmend();
  await flushPromises();
  const popup = wrapper.get("[data-amend-target-list]");
  const search = popup.get('[role="combobox"]');
  const options = popup.findAll('[role="option"]');
  expect(options[0]!.text()).toContain("Latest commit");
  expect(options[0]!.attributes("aria-selected")).toBe("true");
  expect(search.attributes("aria-activedescendant")).toBe(options[0]!.attributes("id"));
  await search.trigger("keydown", { key: "ArrowDown" });
  expect(search.attributes("aria-activedescendant")).toBe(options[1]!.attributes("id"));
  await search.trigger("keydown", { key: "Enter", isComposing: true });
  expect(m.commit.selectEarlierAmend).not.toHaveBeenCalled();
  await search.trigger("keydown", { key: "Enter" });
  expect(m.commit.selectEarlierAmend).toHaveBeenCalledExactlyOnceWith(previous);
  await openAmend();
  await flushPromises();
  const reopened = wrapper.get("[data-amend-target-list]");
  await reopened.get("input").setValue("latest com");
  expect(reopened.findAll('[role="option"]')).toHaveLength(1);
  expect(reopened.findAll("mark").map(mark => mark.text())).toEqual(["com", "Latest", "com"]);
  await reopened.get("input").trigger("keydown", { key: "Enter" });
  expect(m.commit.setAmend).toHaveBeenCalledExactlyOnceWith(true);
});

it("discards amend candidates from a previous repository session", async () => {
  const pending = deferred<(typeof previous)[]>();
  m.targets.mockReturnValueOnce(pending.promise).mockResolvedValueOnce([]);
  await openAmend();
  ++m.workspace.navigation;
  m.workspace.repoPath = "B";
  await flushPromises();
  expect(wrapper.find("[data-amend-target-list]").exists()).toBe(false);
  await openAmend();
  pending.resolve([previous]);
  await flushPromises();
  expect(wrapper.get("[data-amend-target-list]").text()).not.toContain(previous.subject);
});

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
  await options.get("[data-run-commit-checks]").trigger("click");
  expect(m.commit.runChecks).toHaveBeenCalledOnce();
  expect(m.commit.commit).not.toHaveBeenCalled();
});

it("shows the author and date under the message, and gives each options entry its own focus", async () => {
  const gear = wrapper.get('button[data-commit-options-trigger="gear"]');
  await gear.trigger("click");
  await flushPromises();
  const popup = () => wrapper.get('[aria-label="commit.options"][role="dialog"]');
  const authorInput = () => popup().get<HTMLInputElement>('input:not([type])');
  expect(document.activeElement).not.toBe(authorInput().element);
  await authorInput().setValue("Sample Author <qa@example.invalid>");
  await popup().get('input[type="datetime-local"]').setValue("2005-04-03T02:01:09");
  const summary = wrapper.get("[data-commit-author-summary]");
  const author = summary.get('button[data-commit-options-trigger="author"]');
  expect(author.text()).toBe("Sample Author");
  expect(author.attributes("title")).toBe("Sample Author <qa@example.invalid>");
  expect(summary.find('[title="commit.authorDate"]').exists()).toBe(true);
  await author.trigger("click");
  await flushPromises();
  expect(author.attributes("aria-expanded")).toBe("true");
  expect(gear.attributes("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(authorInput().element);
  expect(authorInput().element.selectionEnd).toBe(m.commit.author.length);
  await popup().get('[aria-label="commit.clearAuthorDate"]').trigger("click");
  expect(m.commit.authorDate).toBe("");
  expect(summary.find('[title="commit.authorDate"]').exists()).toBe(false);
  await authorInput().trigger("keydown", { key: "Escape" });
  await flushPromises();
  expect(author.attributes("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(author.element);
});

it("closes commit options on navigation without running a check against the next repository", async () => {
  await wrapper.get('button[data-commit-options-trigger="gear"]').trigger("click");
  await flushPromises();
  const action = wrapper.get('[data-run-commit-checks]');
  m.workspace.navigation++;
  await action.trigger("click");
  expect(m.commit.runChecks).not.toHaveBeenCalled();
  expect(wrapper.find('[data-run-commit-checks]').exists()).toBe(false);
});

it("keeps the actions outside the scrollable message body with full accessible labels", async () => {
  m.commit.amendLoading = true;
  await flushPromises();
  const actions = wrapper.get("[data-commit-actions]");
  const body = wrapper.get('[role="status"]').element.parentElement!;
  expect(body.contains(wrapper.get("[data-commit-message-editor]").element)).toBe(true);
  expect(body.contains(actions.element)).toBe(false);
  const push = actions.get("[data-commit-push]");
  expect(push.attributes("aria-label")).toBe("commit.amendAndPush");
  expect(push.attributes("title")).toBe("commit.amendAndPush");

  m.commit.amendLoading = false;
  m.commit.amend = false;
  m.commit.commitAllWhenNothingStaged = true;
  m.changes.stagingMode = true;
  m.changes.unstaged = [{ path: "tracked.txt" }];
  await flushPromises();
  expect(push.attributes("aria-label")).toBe("commit.commitAllAndPush");
  expect(actions.text()).toContain("commit.commitAll");
});

it("inspects the subject/body separator and inserts an undoable blank line only on request", async () => {
  setMessage("Subject\nBody\n\nSigned-off-by: A <a@example.test>");
  await flushPromises();
  const alert = wrapper.get("[data-commit-message-inspection]");
  expect(alert.text()).toContain("commit.missingBlankLine");
  expect(m.commit.message).toBe("Subject\nBody\n\nSigned-off-by: A <a@example.test>");
  await alert.get("button").trigger("click");
  expect(m.commit.message).toBe("Subject\n\nBody\n\nSigned-off-by: A <a@example.test>");
  expect(wrapper.find("[data-commit-message-inspection]").exists()).toBe(false);
  const editor = EditorView.findFromDOM(wrapper.get(".cm-editor").element as HTMLElement)!;
  expect(undo(editor)).toBe(true);
  await flushPromises();
  expect(m.commit.message).toBe("Subject\nBody\n\nSigned-off-by: A <a@example.test>");
  expect(wrapper.find("[data-commit-message-inspection]").exists()).toBe(true);
});

it.each(["Subject", "Subject\n", "Subject\n  \nBody"])(
  "does not flag a missing separator for %j",
  async (message) => {
    setMessage(message);
    await flushPromises();
    expect(wrapper.find("[data-commit-message-inspection]").exists()).toBe(false);
  },
);

it("lets workspace settings control message warnings and the right margin without relaunch", async () => {
  m.settings.settings.git.commitMessage = {
    limitSubject: false, blankLineAfterSubject: false, limitBody: true, bodyLimit: 20,
    showRightMargin: true,
  };
  setMessage(`${"long subject ".repeat(9)}\nThis line is over the configured body margin.`);
  await flushPromises();
  expect(wrapper.find("[data-commit-message-inspection]").exists()).toBe(false);
  expect(wrapper.get("[data-commit-body-inspection]").text()).toContain("commit.bodyLineTooLong");
  expect(wrapper.get("[data-commit-message-editor]").attributes("data-message-margin")).toBe("20");
  m.settings.settings.git.commitMessage.showRightMargin = false;
  await flushPromises();
  expect(wrapper.get("[data-commit-message-editor]").attributes("data-message-margin")).toBeUndefined();
});

it("reformats body prose without changing the subject, list or trailer and undoes in one step", async () => {
  m.settings.settings.git.commitMessage = { limitBody: true, bodyLimit: 20, wrapAtMargin: true };
  const previous = "Do not reflow this long subject\n\none two three four five six seven\n- leave this long list line intact\nSigned-off-by: Name <n@example.org>";
  setMessage(previous);
  await flushPromises();
  await wrapper.get("[data-commit-body-inspection] button").trigger("click");
  expect(m.commit.message).toBe(previous.replace("four five", "four\nfive"));
  const editor = EditorView.findFromDOM(wrapper.get(".cm-editor").element as HTMLElement)!;
  expect(undo(editor)).toBe(true);
  expect(m.commit.message).toBe(previous);
});

it("wraps newly typed body text as a single CodeMirror transaction, never the subject", async () => {
  m.settings.settings.git.commitMessage = { limitBody: true, bodyLimit: 20, wrapAtMargin: true };
  await flushPromises();
  const prior = "A very long commit subject\n\none two three four";
  m.commit.message = prior;
  await flushPromises();
  const editor = EditorView.findFromDOM(wrapper.get(".cm-editor").element as HTMLElement)!;
  const end = editor.state.doc.length;
  editor.dispatch({ changes: { from: end, insert: " five" }, selection: { anchor: end + 5 }, userEvent: "input.type" });
  expect(m.commit.message).toBe(`${prior}\nfive`);
  expect(undo(editor)).toBe(true);
  expect(m.commit.message).toBe(prior);
  editor.dispatch({ changes: { from: 2, insert: "very " }, selection: { anchor: 7 }, userEvent: "input.type" });
  expect(m.commit.message).toBe(prior.replace("A very", "A very very"));
});

it("shows check progress and the failure detail, and retries without committing", async () => {
  m.commit.checking = true;
  await flushPromises();
  const feedback = () => wrapper.get("[data-commit-check-feedback]");
  expect(feedback().text()).toContain("commit.checksRunning");
  m.commit.checking = false;
  m.commit.checkResult = { status: "failed", detail: "src/file.md:40: trailing whitespace\n+line " };
  await flushPromises();
  expect(feedback().get("[data-commit-check-detail]").text()).toContain("src/file.md:40: trailing whitespace");
  m.commit.checkResult.stale = true;
  await flushPromises();
  expect(feedback().text()).toContain("commit.checksStale");
  expect(feedback().find("[data-commit-check-detail]").exists()).toBe(false);
  await feedback().get('[aria-label="commit.rerunChecks"]').trigger("click");
  expect(m.commit.runChecks).toHaveBeenCalledOnce();
  expect(m.commit.commit).not.toHaveBeenCalled();
  expect(m.commit.message).toBe("draft");
});

it("loads trailer authors once per repository session and discards late results after a switch", async () => {
  const previous = deferred<{ identities: string[] }>();
  m.logUsers.mockReturnValueOnce(previous.promise)
    .mockResolvedValueOnce({ identities: ["Second Repo <second@example.invalid>"] });
  const field = wrapper.get<HTMLElement>(".cm-content");
  const view = EditorView.findFromDOM(field.element)!;
  const openTrailer = async () => {
    const insert = "Reviewed-by: ";
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert }, selection: { anchor: insert.length } });
    await field.trigger("keydown", { key: " ", code: "Space", ctrlKey: true });
  };
  await openTrailer();
  await vi.waitFor(() => expect(m.logUsers).toHaveBeenCalledWith("A"));
  m.workspace.repoPath = "B";
  m.workspace.repoId = "B";
  m.workspace.navigation++;
  await flushPromises();
  await openTrailer();
  await vi.waitFor(() => expect(wrapper.get("[role=option]").text()).toBe("Second Repo <second@example.invalid>"));
  previous.resolve({ identities: ["First Repo <first@example.invalid>"] });
  await flushPromises();
  expect(wrapper.findAll("[role=option]").map((option) => option.text())).toEqual(["Second Repo <second@example.invalid>"]);
  await field.trigger("keydown", { key: "Escape" });
  await openTrailer();
  await vi.waitFor(() => expect(wrapper.get("[role=option]").text()).toBe("Second Repo <second@example.invalid>"));
  expect(m.logUsers.mock.calls).toEqual([["A"], ["B"]]);
});
