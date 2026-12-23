import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { reactive, shallowRef } from "vue";
import BranchesPane from "./BranchesPane.vue";
import BranchesPopup from "./BranchesPopup.vue";
import CompareBranchesDialog from "./CompareBranchesDialog.vue";
import CreateTagDialog from "./CreateTagDialog.vue";
import { useBranchesStore } from "@/stores/branchesStore";
import type { RefEntry } from "@/lib/backend";

const mocks = vi.hoisted(() => ({
  backend: { refsList: vi.fn(), remoteList: vi.fn(), branchCreate: vi.fn() },
  log: {
    filters: { revisions: [] as string[] },
    setRevisions: vi.fn(),
    applyFilters: vi.fn(),
    load: vi.fn(),
  },
  rewrite: { merge: vi.fn(), rebase: vi.fn() },
  dialog: vi.fn(),
}));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/i18n", () => ({ i18n: { global: { t: (key: string) => key } } }));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks.backend }));
vi.mock("@/stores/workspaceStore", () => ({
  useWorkspaceStore: () => ({
    repoPath: "repo",
    repoId: "repo",
    gitDir: "repo/.git",
    isRepo: true,
    navigationToken: () => 0,
  }),
}));
vi.mock("@/stores/settingsStore", () => ({
  useSettingsStore: () => ({ settings: { git: { groupBranchesByDirectory: false } } }),
}));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => ({ refresh: vi.fn() }) }));
vi.mock("@/stores/logStore", () => ({ useLogStore: () => mocks.log }));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => mocks.rewrite }));
vi.mock("@/stores/syncStore", () => ({ useSyncStore: () => ({}) }));
vi.mock("@/actions", () => ({ runAction: vi.fn() }));
vi.mock("@/composables/useToast", () => ({ toast: vi.fn(), dismissToast: vi.fn() }));
vi.mock("@/composables/useDialog", () => ({
  openDialog: mocks.dialog,
  useDialogState: () => shallowRef(null),
}));

function entry(kind: RefEntry["kind"], name: string): RefEntry {
  const prefix =
    kind === "tag" ? "refs/tags/" : kind === "remoteBranch" ? "refs/remotes/" : "refs/heads/";
  return {
    kind,
    name,
    fullName: prefix + name,
    sha: prefix + name,
    upstream: null,
    ahead: 0,
    behind: 0,
    isHead: false,
    isFavorite: false,
    subject: "",
    committerTime: 0,
    peeledSha: null,
  };
}
const targets = [
  entry("localBranch", "topic"),
  entry("remoteBranch", "origin/topic"),
  entry("tag", "topic"),
];
const collision = entry("tag", "origin/topic");
let pinia: ReturnType<typeof createPinia>;
let wrapper: ReturnType<typeof shallowMount> | undefined;
beforeEach(() => {
  vi.resetAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
  mocks.log.filters = reactive({ revisions: [] as string[] });
  mocks.log.setRevisions.mockImplementation((revisions: string[]) => {
    mocks.log.filters.revisions = revisions;
  });
  mocks.backend.refsList.mockResolvedValue({
    local: [targets[0]],
    remote: [targets[1]],
    tags: [targets[2], collision],
    recent: [],
    current: "main",
    detached: false,
  });
  mocks.backend.remoteList.mockResolvedValue([]);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  disposePinia(pinia);
  vi.unstubAllGlobals();
});
async function fixture(component: typeof BranchesPane | typeof BranchesPopup) {
  useBranchesStore().popupOpen = true;
  wrapper = shallowMount(component, {
    global: {
      stubs: {
        VirtualList: false,
        Button: false,
        ContextMenuSurface: {
          props: ["open"],
          template: '<div v-if="open" data-menu><slot /></div>',
        },
      },
    },
  });
  await flushPromises();
}
function row(target: RefEntry) {
  const matches = wrapper!.findAll(`button[aria-label="${target.name}"]`);
  return matches[target.kind === "tag" ? 1 : 0]!;
}
async function choose(target: RefEntry, action: string) {
  await row(target).trigger("contextmenu");
  await wrapper!
    .get("[data-menu]")
    .findAll("button")
    .find((b) => b.text() === action)!
    .trigger("click");
  await flushPromises();
}

it.each(targets)("selects only $fullName in Log despite a matching short name", async (target) => {
  await fixture(BranchesPane);
  await row(target).trigger("click");
  expect(mocks.log.setRevisions).toHaveBeenCalledExactlyOnceWith([target.fullName]);
  expect(mocks.log.applyFilters).toHaveBeenCalledOnce();
  const highlighted = wrapper!.findAll(".bg-selection\\/40");
  expect(highlighted).toHaveLength(1);
  expect(highlighted[0]!.element).toBe(row(target).element.parentElement);
});

it("follows exact filters after remount and does not keep an obsolete clicked row", async () => {
  await fixture(BranchesPane);
  await row(targets[0]!).trigger("click");
  mocks.log.filters.revisions = [targets[2]!.fullName];
  await flushPromises();
  expect(wrapper!.findAll(".bg-selection\\/40")).toHaveLength(1);
  expect(row(targets[2]!).element.parentElement!.classList.contains("bg-selection/40")).toBe(true);
  wrapper!.unmount();
  wrapper = undefined;
  await fixture(BranchesPane);
  expect(row(targets[2]!).element.parentElement!.classList.contains("bg-selection/40")).toBe(true);
  mocks.log.filters.revisions = [];
  await flushPromises();
  expect(wrapper!.findAll(".bg-selection\\/40")).toHaveLength(0);
});

describe.each([
  ["pane", BranchesPane],
  ["popup", BranchesPopup],
] as const)("%s revision targets", (_, component) => {
  it.each(targets)("creates a branch from $fullName", async (target) => {
    mocks.dialog.mockResolvedValue({ name: "new-topic", checkout: false, force: false });
    await fixture(component);
    await choose(target, "branches.newBranchFrom");
    expect(mocks.backend.branchCreate).toHaveBeenCalledExactlyOnceWith({
      path: "repo",
      name: "new-topic",
      startPoint: target.fullName,
      checkout: false,
      force: false,
    });
  });
  it.each(targets)("compares the current branch against $fullName", async (target) => {
    await fixture(component);
    await choose(target, "branches.compareWithCurrent");
    expect(mocks.dialog).toHaveBeenCalledWith(CompareBranchesDialog, {
      left: "refs/heads/main",
      right: target.fullName,
    });
  });
  it.each(targets)("merges $fullName", async (target) => {
    await fixture(component);
    await choose(target, "branches.mergeIntoCurrent");
    expect(mocks.rewrite.merge).toHaveBeenCalledExactlyOnceWith({ branches: [target.fullName] });
  });
  it.each(targets)("rebases onto $fullName", async (target) => {
    await fixture(component);
    await choose(target, "branches.rebaseOnto");
    expect(mocks.rewrite.rebase).toHaveBeenCalledExactlyOnceWith({ upstream: target.fullName });
  });
  it("keeps the checkout branch name while qualifying the current upstream", async () => {
    await fixture(component);
    await choose(targets[0]!, "branches.checkoutAndRebase");
    expect(mocks.rewrite.rebase).toHaveBeenCalledExactlyOnceWith({
      upstream: "refs/heads/main",
      branch: "topic",
    });
  });
  it("compares against HEAD when detached", async () => {
    await fixture(component);
    useBranchesStore().refs = { ...useBranchesStore().refs!, current: "f876ce0", detached: true };
    await choose(targets[0]!, "branches.compareWithCurrent");
    expect(mocks.dialog).toHaveBeenCalledWith(CompareBranchesDialog, {
      left: "HEAD",
      right: "refs/heads/topic",
    });
  });
});

it.each([false, true])(
  "creates a branch from the popup toolbar with detached=%s",
  async (detached) => {
    await fixture(BranchesPopup);
    if (detached)
      useBranchesStore().refs = { ...useBranchesStore().refs!, current: "f876ce0", detached: true };
    mocks.dialog.mockResolvedValue({ name: "new-topic", checkout: false, force: false });
    await wrapper!
      .findAll("button")
      .find((b) => b.text() === "branches.newBranch")!
      .trigger("click");
    await flushPromises();
    expect(mocks.backend.branchCreate).toHaveBeenCalledExactlyOnceWith({
      path: "repo",
      name: "new-topic",
      startPoint: detached ? "HEAD" : "refs/heads/main",
      checkout: false,
      force: false,
    });
  },
);

it.each([false, true])(
  "creates a tag from the current commit with detached=%s",
  async (detached) => {
    await fixture(BranchesPopup);
    if (detached)
      useBranchesStore().refs = { ...useBranchesStore().refs!, current: "f876ce0", detached: true };
    await wrapper!
      .findAll("button")
      .find((b) => b.text() === "branches.newTag")!
      .trigger("click");
    await flushPromises();
    expect(mocks.dialog).toHaveBeenCalledWith(CreateTagDialog, {
      target: detached ? "HEAD" : "refs/heads/main",
    });
  },
);
