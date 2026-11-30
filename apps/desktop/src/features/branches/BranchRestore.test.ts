import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, shallowMount } from "@vue/test-utils";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { reactive, shallowRef } from "vue";
import BranchesPane from "./BranchesPane.vue";
import BranchesPopup from "./BranchesPopup.vue";
import ToastHost from "@/components/common/ToastHost.vue";
import { useBranchesStore } from "@/stores/branchesStore";
import { dismissToast, useToasts } from "@/composables/useToast";
import { i18n } from "@/i18n";
import type { RefEntry } from "@/lib/backend";

const mocks = vi.hoisted(() => ({
  ws: {} as { repoPath: string; repoId: string; gitDir: string; isRepo: boolean; generation: number; navigationToken(): number },
  backend: { refsList: vi.fn(), remoteList: vi.fn(), branchDelete: vi.fn(), branchRestore: vi.fn(), remoteDeleteBranch: vi.fn() },
  changes: { refresh: vi.fn() }, log: { filters: { revisions: [] }, load: vi.fn() }, dialog: vi.fn(),
}));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks.backend }));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.ws }));
vi.mock("@/stores/settingsStore", () => ({ useSettingsStore: () => ({ settings: { git: {} } }) }));
vi.mock("@/stores/changesStore", () => ({ useChangesStore: () => mocks.changes }));
vi.mock("@/stores/logStore", () => ({ useLogStore: () => mocks.log }));
vi.mock("@/stores/rewriteStore", () => ({ useRewriteStore: () => ({}) }));
vi.mock("@/stores/syncStore", () => ({ useSyncStore: () => ({}) }));
vi.mock("@/actions", () => ({ runAction: vi.fn() }));
vi.mock("@/composables/useDialog", () => ({ openDialog: mocks.dialog, useDialogState: () => shallowRef(null) }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const topic: RefEntry = { name: "topic", fullName: "refs/heads/topic", kind: "localBranch", sha: "a".repeat(40),
  upstream: null, ahead: 0, behind: 0, isHead: false, isFavorite: false, subject: "", committerTime: 0, peeledSha: null };
let pinia: ReturnType<typeof createPinia>;
let wrapper: ReturnType<typeof shallowMount> | undefined;
let host: ReturnType<typeof mount>;
beforeEach(() => {
  vi.resetAllMocks(); pinia = createPinia(); setActivePinia(pinia);
  mocks.ws = reactive({ repoPath: "A", repoId: "A", gitDir: "A/.git", isRepo: true, generation: 0,
    navigationToken() { return this.generation; } });
  mocks.backend.refsList.mockResolvedValue({ local: [topic], remote: [], tags: [], recent: [], current: "main", detached: false });
  mocks.backend.remoteList.mockResolvedValue([]);
  mocks.backend.branchDelete.mockResolvedValue({ sha: topic.sha });
  mocks.dialog.mockResolvedValue(true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  host = mount(ToastHost, { global: { plugins: [i18n] } });
});
afterEach(() => {
  wrapper?.unmount(); wrapper = undefined; host.unmount();
  for (const item of useToasts().value) dismissToast(item.id);
  disposePinia(pinia); vi.unstubAllGlobals(); i18n.global.locale.value = "en";
});
async function remove(component: typeof BranchesPane | typeof BranchesPopup, name = "topic") {
  useBranchesStore().popupOpen = true;
  wrapper = shallowMount(component, { global: { plugins: [i18n], stubs: {
    VirtualList: false, ContextMenuSurface: { props: ["open"], template: '<div v-if="open" data-menu><slot /></div>' },
  } } });
  await flushPromises();
  await wrapper.get(`button[aria-label="${name}"]`).trigger("contextmenu");
  await wrapper.get("[data-menu]").findAll("button").find(b => b.text() === i18n.global.t("branches.delete"))!.trigger("click");
  await flushPromises();
  mocks.backend.refsList.mockClear(); mocks.backend.remoteList.mockClear();
  mocks.changes.refresh.mockClear(); mocks.log.load.mockClear();
}
function restoreButton() {
  const button = host.findAll("button").find(b => b.text() === i18n.global.t("branches.restore"));
  expect(button, "deleted-branch notification must expose Restore").toBeDefined();
  return button!;
}
function navigate() { ++mocks.ws.generation; mocks.ws.repoPath = mocks.ws.repoId = "B"; mocks.ws.gitDir = "B/.git"; }

describe.each([["pane", BranchesPane, "zh-CN"], ["popup", BranchesPopup, "en"]] as const)("%s delete recovery", (_, component, locale) => {
  beforeEach(() => { i18n.global.locale.value = locale; });
  it("keeps one pending action and restores the full saved SHA without checkout", async () => {
    const gate = deferred<null>(); mocks.backend.branchRestore.mockReturnValue(gate.promise);
    await remove(component);
    expect(host.text()).toContain(topic.sha.slice(0, 7));
    const button = restoreButton(); const action = useToasts().value.find(t => t.action)!.action!;
    await button.trigger("click"); await flushPromises();
    expect(button.attributes("disabled")).toBeDefined();
    action.onClick();
    expect(mocks.backend.branchRestore).toHaveBeenCalledExactlyOnceWith({ path: "A", name: "topic", sha: topic.sha });
    expect(useToasts().value.some(t => t.action)).toBe(true);
    gate.resolve(null); await flushPromises();
    expect(useToasts().value.some(t => t.action)).toBe(false);
    expect(host.text()).toContain(i18n.global.t("branches.restored", { name: "topic" }));
    expect(mocks.backend.refsList).toHaveBeenCalledOnce();
    expect(mocks.log.load).toHaveBeenCalledWith(true);
  });
  it("retains recovery after failure and permits an explicit retry", async () => {
    mocks.backend.branchRestore.mockRejectedValueOnce(new Error("branch already exists"));
    await remove(component); await restoreButton().trigger("click"); await flushPromises();
    expect(host.text()).toContain("branch already exists");
    expect(restoreButton().attributes("disabled")).toBeUndefined();
    expect(mocks.log.load).not.toHaveBeenCalled();
    mocks.backend.branchRestore.mockResolvedValueOnce(null);
    await restoreButton().trigger("click"); await flushPromises();
    expect(mocks.backend.branchRestore).toHaveBeenCalledTimes(2);
    expect(useToasts().value.some(t => t.action)).toBe(false);
  });
  it("allows recovery after the originating menu component closes", async () => {
    await remove(component); wrapper!.unmount(); wrapper = undefined;
    await restoreButton().trigger("click"); await flushPromises();
    expect(mocks.backend.branchRestore).toHaveBeenCalledWith({ path: "A", name: "topic", sha: topic.sha });
  });
  it.each(["different repository", "same-path navigation"])("disables stale recovery after %s", async kind => {
    await remove(component);
    const action = useToasts().value.find(t => t.action)!.action!;
    if (kind === "different repository") navigate(); else ++mocks.ws.generation;
    await flushPromises();
    expect(restoreButton().attributes("disabled")).toBeDefined();
    action.onClick();
    expect(mocks.backend.branchRestore).not.toHaveBeenCalled();
  });
  it.each(["success", "failure"])("ignores late restore %s after navigation", async outcome => {
    const gate = deferred<null>(); mocks.backend.branchRestore.mockReturnValue(gate.promise);
    await remove(component); await restoreButton().trigger("click"); navigate();
    if (outcome === "success") gate.resolve(null); else gate.reject(new Error("old failure"));
    await flushPromises();
    expect(mocks.backend.refsList).not.toHaveBeenCalled(); expect(mocks.log.load).not.toHaveBeenCalled();
    expect(host.text()).not.toContain("old failure");
    expect(host.text()).not.toContain(i18n.global.t("branches.restored", { name: "topic" }));
  });
  it("does not offer another write after restoration succeeds but Log refresh fails", async () => {
    await remove(component); mocks.log.load.mockRejectedValueOnce(new Error("read failed"));
    await restoreButton().trigger("click"); await flushPromises();
    expect(mocks.backend.branchRestore).toHaveBeenCalledOnce();
    expect(useToasts().value.some(t => t.action)).toBe(false);
    expect(host.text()).toContain(i18n.global.t("branches.restoreRefreshFailed"));
  });
});

it("does not promise local restoration when deleting a remote branch", async () => {
  mocks.backend.refsList.mockResolvedValue({ local: [], remote: [{ ...topic, name: "origin/topic", fullName: "refs/remotes/origin/topic", kind: "remoteBranch" }], tags: [], recent: [], current: "main", detached: false });
  await remove(BranchesPane, "origin/topic");
  expect(mocks.dialog.mock.calls[0]![1].message).toBe(i18n.global.t("branches.deleteRemoteHint"));
  expect(mocks.backend.remoteDeleteBranch).toHaveBeenCalledWith({ path: "A", remote: "origin", branch: "topic" });
  expect(useToasts().value.some(t => t.action)).toBe(false);
});
