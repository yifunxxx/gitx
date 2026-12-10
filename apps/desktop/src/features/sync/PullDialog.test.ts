import { beforeEach, expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { reactive } from "vue";
import PullDialog from "./PullDialog.vue";

const mocks = vi.hoisted(() => ({
  ws: {} as { repoPath: string; repoId: string; isRepo: boolean; navigation: number; navigationToken(): number; branch: { head: string; upstream: string } | null },
  branches: { loading: false, hasFreshRefs: vi.fn(), refs: null as { local: { isHead: boolean; name: string; upstream: string | null; upstreamRemote?: string; upstreamBranch?: string }[] } | null, refresh: vi.fn(), error: null, remotes: [{ name: "origin" }] },
  sync: { pull: vi.fn(), pulling: false },
  close: vi.fn(),
}));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => mocks.ws }));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => mocks.branches }));
vi.mock("@/stores/syncStore", () => ({ useSyncStore: () => mocks.sync }));
vi.mock("@/composables/useDialog", () => ({ closeDialog: mocks.close }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.sync = reactive({ pull: vi.fn(), pulling: false });
  mocks.ws = reactive({
    repoPath: "A",
    repoId: "repo-A",
    isRepo: true,
    navigation: 1,
    navigationToken() { return this.navigation; },
    branch: { head: "feature/local", upstream: "origin/feature/remote" },
  });
  mocks.branches = reactive({ ...mocks.branches, loading: false, refs: null });
  mocks.branches.remotes = [{ name: "origin" }];
  mocks.branches.refresh.mockResolvedValue(true);
});

it("uses the tracking branch immediately and prevents Pull while remotes load", async () => {
  let ready!: (value: boolean) => void;
  mocks.branches.refresh.mockReturnValue(
    new Promise<boolean>((resolve) => {
      ready = resolve;
    }),
  );
  const wrapper = mount(PullDialog);
  expect(wrapper.get<HTMLInputElement>('input:not([type="checkbox"])').element.value).toBe(
    "feature/remote",
  );
  const submit = wrapper.findAll("button").find((button) => button.text() === "Pull")!;
  expect(submit.attributes("disabled")).toBeDefined();
  await submit.trigger("click");
  expect(mocks.sync.pull).not.toHaveBeenCalled();
  ready(true);
  await flushPromises();
  expect(submit.attributes("disabled")).toBeUndefined();
  await submit.trigger("click");
  expect(mocks.sync.pull).toHaveBeenCalledWith(
    expect.objectContaining({ remote: "origin", branch: "feature/remote" }),
  );
  wrapper.unmount();
});

it("does not submit an old dialog after switching away and back to its repository", async () => {
  const wrapper = mount(PullDialog);
  await flushPromises();
  mocks.ws.repoPath = "B";
  mocks.ws.repoPath = "A";
  await flushPromises();
  const submit = wrapper.findAll("button").find((button) => button.text() === "Pull")!;
  expect(submit.attributes("disabled")).toBeDefined();
  expect(wrapper.get('[role="alert"]').text()).toBe("syncUi.repositoryChanged");
  wrapper.unmount();
});

it("does not close another dialog when a dismissed pull finishes", async () => {
  let finish!: () => void;
  mocks.sync.pull.mockReturnValue(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const wrapper = mount(PullDialog);
  await flushPromises();
  await wrapper
    .findAll("button")
    .find((button) => button.text() === "Pull")!
    .trigger("click");
  wrapper.unmount();
  finish();
  await flushPromises();
  expect(mocks.close).not.toHaveBeenCalled();
});

it("prevents combining squash with a forced merge commit", async () => {
  const wrapper = mount(PullDialog);
  await flushPromises();
  const boxes = wrapper.findAll('input[type="checkbox"]');
  await boxes[3]!.setValue(true);
  expect(boxes[2]!.attributes("disabled")).toBeDefined();
  await boxes[3]!.setValue(false);
  await boxes[2]!.setValue(true);
  expect(boxes[3]!.attributes("disabled")).toBeDefined();
  wrapper.unmount();
});

it.each(["superseded", "failed"])("retries a %s remote refresh before enabling Pull", async (mode) => {
  if (mode === "superseded") mocks.branches.refresh.mockResolvedValueOnce(false);
  else mocks.branches.refresh.mockRejectedValueOnce(new Error("cannot read remotes"));
  const wrapper = mount(PullDialog);
  await flushPromises();
  const submit = wrapper.findAll("button").find((button) => button.text() === "Pull")!;
  expect(submit.attributes("disabled")).toBeDefined();
  expect(wrapper.get('[role="alert"]').text()).toBe(
    mode === "superseded" ? "merge.branchLoadFailed" : "cannot read remotes",
  );
  await submit.trigger("click");
  expect(mocks.sync.pull).not.toHaveBeenCalled();
  await wrapper.findAll("button").find((button) => button.text() === "empty.retry")!.trigger("click");
  await flushPromises();
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  await submit.trigger("click");
  expect(mocks.sync.pull).toHaveBeenCalledWith(expect.objectContaining({
    remote: "origin", branch: "feature/remote",
  }));
  wrapper.unmount();
});

it("locks pull options until a pending request settles and keeps the chosen options for retry", async () => {
  let fail!: () => void;
  mocks.sync.pull.mockImplementationOnce(async () => {
    mocks.sync.pulling = true;
    try {
      await new Promise<void>((_, reject) => { fail = () => reject(new Error("offline")); });
    } finally {
      mocks.sync.pulling = false;
    }
  });
  const wrapper = mount(PullDialog);
  await flushPromises();
  const boxes = wrapper.findAll<HTMLInputElement>('input[type="checkbox"]');
  const noVerify = boxes.at(-1)!;
  await noVerify.setValue(true);
  const submit = wrapper.findAll("button").find((b) => b.text() === "Pull")!;
  await submit.trigger("click");
  expect(boxes.every((b) => b.element.closest("fieldset:disabled") !== null)).toBe(true);
  expect(wrapper.get('[role="status"]').text()).toBe("syncUi.pulling");
  expect(submit.attributes("disabled")).toBeDefined();
  fail();
  await flushPromises();
  expect(noVerify.element.closest("fieldset:disabled")).toBeNull();
  expect(noVerify.element.checked).toBe(true);
  expect(wrapper.find('[role="status"]').exists()).toBe(false);
  await submit.trigger("click");
  expect(mocks.sync.pull).toHaveBeenLastCalledWith(expect.objectContaining({ noVerify: true }));
  wrapper.unmount();
});

it("invalidates a ready pull dialog when navigation restarts at the same path", async () => {
  const wrapper = mount(PullDialog);
  await flushPromises();
  ++mocks.ws.navigation;
  await flushPromises();
  const submit = wrapper.findAll("button").find((button) => button.text() === "Pull")!;
  expect(submit.attributes("disabled")).toBeDefined();
  await submit.trigger("click");
  expect(mocks.sync.pull).not.toHaveBeenCalled();
  expect(wrapper.get('[role="alert"]').text()).toBe("syncUi.repositoryChanged");
  wrapper.unmount();
});

it("ignores a pending pull completion after same-path navigation", async () => {
  let finish!: () => void;
  mocks.sync.pull.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
  const wrapper = mount(PullDialog);
  await flushPromises();
  await wrapper.findAll("button").find((button) => button.text() === "Pull")!.trigger("click");
  ++mocks.ws.navigation;
  finish();
  await flushPromises();
  expect(mocks.close).not.toHaveBeenCalled();
  wrapper.unmount();
});

it.each([
  { upstream: "team/release/stable", remote: "team", branch: "release/stable" },
  { upstream: null, remote: "origin", branch: "feature/local" },
])("fills a missing branch from refreshed HEAD ($upstream)", async ({ upstream, remote, branch }) => {
  mocks.ws.branch = null;
  mocks.branches.remotes.push({ name: "team" });
  mocks.branches.refresh.mockImplementationOnce(async () => {
    mocks.branches.refs = { local: [{ isHead: true, name: "feature/local", upstream }] };
    return true;
  });
  const wrapper = mount(PullDialog);
  await flushPromises();
  expect(wrapper.get<HTMLInputElement>('input:not([type="checkbox"])').element.value).toBe(branch);
  const submit = wrapper.findAll("button").find((b) => b.text() === "Pull")!;
  expect(submit.attributes("disabled")).toBeUndefined();
  await submit.trigger("click");
  expect(mocks.sync.pull).toHaveBeenCalledWith(expect.objectContaining({ remote, branch }));
  wrapper.unmount();
});

it.each([
  ["team/mirror", "release"],
  ["team", "mirror/release"],
  [".", "local/release"],
])("uses the configured pull source %s and branch %s when remote names overlap", async (remote, branch) => {
  mocks.ws.branch = { head: "main", upstream: "mapped/release" };
  mocks.branches.remotes = [{ name: "team" }, { name: "team/mirror" }];
  mocks.branches.refs = {
    local: [{ isHead: true, name: "main", upstream: "mapped/release", upstreamRemote: remote, upstreamBranch: branch }],
  };
  const wrapper = mount(PullDialog);
  await flushPromises();
  expect(wrapper.text()).toContain("git pull --progress --no-edit " + remote + " " + branch);
  await wrapper.findAll("button").find((b) => b.text() === "Pull")!.trigger("click");
  expect(mocks.sync.pull).toHaveBeenCalledWith(expect.objectContaining({ remote, branch }));
  wrapper.unmount();
});

it.each([true, false])("waits for the replacement refresh to settle (success=%s)", async (success) => {
  mocks.branches.refresh.mockImplementationOnce(async () => {
    mocks.branches.loading = true;
    return false;
  });
  const wrapper = mount(PullDialog);
  await flushPromises();
  const submit = wrapper.findAll("button").find((button) => button.text() === "Pull")!;
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  expect(submit.attributes("disabled")).toBeDefined();
  mocks.branches.hasFreshRefs.mockReturnValue(success);
  mocks.branches.loading = false;
  await flushPromises();
  expect(wrapper.find('[role="alert"]').exists()).toBe(!success);
  expect(submit.attributes("disabled") === undefined).toBe(success);
  wrapper.unmount();
});
