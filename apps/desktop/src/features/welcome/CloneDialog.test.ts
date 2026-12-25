import { useJobsStore } from "@/stores/jobsStore";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import CloneDialog from "./CloneDialog.vue";

const mocks = vi.hoisted(() => ({
  cloneRun: vi.fn(),
  cloneCheckUrl: vi.fn(),
  jobCancel: vi.fn(),
  auth: vi.fn(),
  close: vi.fn(),
  toast: vi.fn(),
  prompt: vi.fn(),
  native: vi.fn(),
  directoryPicker: vi.fn(),
  home: vi.fn(),
}));
vi.mock("@/stores/jobsStore", async () => {
  const { reactive } = await import("vue");
  const store = reactive({ running: [] as Array<{ id: string; percent?: number; message?: string }> });
  return { useJobsStore: () => store };
});
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@/lib/backend", () => ({ getBackend: () => mocks }));
vi.mock("@/lib/utils", async (original) => ({ ...(await original<any>()), isTauri: mocks.native }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.directoryPicker }));
vi.mock("@tauri-apps/api/path", () => ({ homeDir: mocks.home }));
vi.mock("@/composables/useCredentials", () => ({ handleAuthFailure: mocks.auth }));
vi.mock("@/composables/useDialog", () => ({
  closeDialog: mocks.close,
  useDialogState: () => ({ value: { id: 23 } }),
}));
vi.mock("@/composables/useToast", () => ({ toast: mocks.toast }));
vi.mock("@/composables/useConfirm", () => ({ promptDialog: mocks.prompt }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  useJobsStore().running.length = 0;
  vi.resetAllMocks();
  vi.useFakeTimers();
  mocks.jobCancel.mockResolvedValue(true);
  mocks.native.mockReturnValue(false);
});
enableAutoUnmount(afterEach);
afterEach(() => vi.useRealTimers());

async function submit(wrapper: ReturnType<typeof mount>) {
  if (wrapper.find("form").exists()) await wrapper.get("form").trigger("submit");
  else await wrapper.findAll("button").find((b) => b.text() === "Clone")!.trigger("click");
}

async function start() {
  const wrapper = mount(CloneDialog);
  await wrapper.findAll("input")[0]!.setValue("https://example.test/repo.git");
  await wrapper.findAll("input")[1]!.setValue("C:/qa/clone");
  await submit(wrapper);
  return wrapper;
}
const cancelButton = (wrapper: ReturnType<typeof mount>) =>
  wrapper.findAll("button").find((b) => ["clone.cancel", "Cancel"].includes(b.text()))!;

it("retries cancellation before registration using only this attempt's unique job ID", async () => {
  const pending = deferred<{ path: string }>();
  mocks.cloneRun.mockReturnValue(pending.promise);
  mocks.jobCancel.mockRejectedValueOnce({ code: "notFound" }).mockResolvedValue(true);
  const wrapper = await start();
  const id = mocks.cloneRun.mock.calls[0]![0].jobId;
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  await cancelButton(wrapper).trigger("click");
  await flushPromises();
  await vi.advanceTimersByTimeAsync(50);
  expect(mocks.jobCancel.mock.calls).toEqual([[id], [id]]);
  pending.reject({ code: "cancelled" });
  await flushPromises();
  expect(mocks.close).toHaveBeenCalledWith(null, 23);
  expect(mocks.auth).not.toHaveBeenCalled();
  expect(mocks.toast).not.toHaveBeenCalled();
  wrapper.unmount();
});

it("stops pending cancellation retries when clone finishes before cancellation", async () => {
  const pending = deferred<{ path: string }>();
  mocks.cloneRun.mockReturnValue(pending.promise);
  mocks.jobCancel.mockRejectedValue({ code: "notFound" });
  const wrapper = await start();
  await cancelButton(wrapper).trigger("click");
  await flushPromises();
  pending.resolve({ path: "C:/qa/clone" });
  await flushPromises();
  await vi.advanceTimersByTimeAsync(300);
  expect(mocks.jobCancel).toHaveBeenCalledTimes(1);
  expect(mocks.close).toHaveBeenCalledWith(null, 23);
  expect(mocks.toast).not.toHaveBeenCalled();
  wrapper.unmount();
});

it("cancels on unmount and ignores a late response without closing another dialog", async () => {
  const pending = deferred<{ path: string }>();
  mocks.cloneRun.mockReturnValue(pending.promise);
  const wrapper = await start();
  wrapper.unmount();
  expect(mocks.jobCancel).toHaveBeenCalledWith(mocks.cloneRun.mock.calls[0]![0].jobId);
  pending.resolve({ path: "C:/qa/clone" });
  await flushPromises();
  expect(mocks.close).not.toHaveBeenCalled();
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("uses a new job ID for an authenticated retry and suppresses duplicate submissions", async () => {
  const pending = deferred<{ path: string }>();
  mocks.cloneRun
    .mockRejectedValueOnce({ code: "authRequired" })
    .mockReturnValueOnce(pending.promise);
  mocks.auth.mockResolvedValue(true);
  const wrapper = await start();
  await flushPromises();
  await submit(wrapper);
  expect(mocks.cloneRun).toHaveBeenCalledTimes(2);
  const [first, second] = mocks.cloneRun.mock.calls;
  expect(second![0].jobId).not.toBe(first![0].jobId);
  await cancelButton(wrapper).trigger("click");
  expect(mocks.jobCancel).toHaveBeenCalledWith(second![0].jobId);
  pending.reject({ code: "cancelled" });
  await flushPromises();
  wrapper.unmount();
});

it("submits only once while the first clone is pending", async () => {
  const pending = deferred<{ path: string }>();
  mocks.cloneRun.mockReturnValue(pending.promise);
  const wrapper = await start();
  await submit(wrapper);
  await submit(wrapper);
  expect(mocks.cloneRun).toHaveBeenCalledTimes(1);
  expect(wrapper.findAll("input")[0]!.attributes("disabled")).toBeDefined();
  pending.resolve({ path: "C:/qa/clone" });
  await flushPromises();
  expect(mocks.close).toHaveBeenCalledWith("C:/qa/clone", 23);
});

it("shows a nonblocking check only after debounce and clears it on submit", async () => {
  const probe = deferred<boolean>();
  const clone = deferred<{ path: string }>();
  mocks.cloneCheckUrl.mockReturnValue(probe.promise);
  mocks.cloneRun.mockReturnValue(clone.promise);
  const wrapper = mount(CloneDialog);
  const field = wrapper.get("#clone-url");
  await field.setValue("https://example.test/slow.git");
  await wrapper.get("#clone-directory").setValue("C:/qa");
  await vi.advanceTimersByTimeAsync(599);
  expect(wrapper.text()).not.toContain("clone.checking");
  await vi.advanceTimersByTimeAsync(1);
  expect(wrapper.text()).toContain("clone.checking");
  expect(field.attributes("aria-describedby")).toBe("clone-url-status");
  const status = wrapper.get("#clone-url-status");
  expect(status.attributes("aria-live")).toBe("polite");
  expect(status.get("svg").classes()).toContain("motion-reduce:animate-none");
  expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(false);
  await submit(wrapper);
  expect(status.text()).toBe("");
  probe.reject({ code: "authRequired" });
  await flushPromises();
  expect(status.text()).toBe("");
  expect(wrapper.text()).toContain("clone.running");
  clone.resolve({ path: "C:/qa/slow" });
  await flushPromises();
});

it("distinguishes an authentication challenge without prompting or blocking clone", async () => {
  mocks.cloneCheckUrl.mockRejectedValueOnce({ code: "authRequired" });
  mocks.cloneRun.mockResolvedValueOnce({ path: "C:/qa/private" });
  const wrapper = mount(CloneDialog);
  await wrapper.get("#clone-url").setValue("https://example.test/private.git");
  await wrapper.get("#clone-directory").setValue("C:/qa");
  await vi.advanceTimersByTimeAsync(600);
  expect(wrapper.text()).toContain("clone.checkAuth");
  expect(wrapper.text()).not.toContain("clone.found");
  expect(mocks.auth).not.toHaveBeenCalled();
  await submit(wrapper);
  await flushPromises();
  expect(mocks.cloneRun).toHaveBeenCalledTimes(1);
  expect(mocks.close).toHaveBeenCalledWith("C:/qa/private", 23);
});

it("clears a pending probe on edit and keeps the new failure when an old challenge arrives", async () => {
  const old = deferred<boolean>();
  mocks.cloneCheckUrl.mockReturnValueOnce(old.promise).mockResolvedValueOnce(false);
  const wrapper = mount(CloneDialog);
  const field = wrapper.get("#clone-url");
  await field.setValue("https://example.test/old.git");
  await vi.advanceTimersByTimeAsync(600);
  await field.setValue("https://example.test/missing.git");
  expect(wrapper.text()).not.toContain("clone.checking");
  await vi.advanceTimersByTimeAsync(600);
  old.reject({ code: "authRequired" });
  await flushPromises();
  expect(wrapper.text()).toContain("clone.checkFailed");
  expect(wrapper.text()).not.toContain("clone.checkAuth");
  await field.setValue("");
  expect(wrapper.text()).not.toContain("clone.checkFailed");
});

it("drops a scheduled URL probe when the user starts cloning immediately", async () => {
  const pending = deferred<{ path: string }>();
  mocks.cloneRun.mockReturnValue(pending.promise);
  const wrapper = await start();
  await vi.advanceTimersByTimeAsync(1000);
  expect(mocks.cloneCheckUrl).not.toHaveBeenCalled();
  expect(wrapper.text()).toContain("clone.running");
  pending.resolve({ path: "C:/qa/clone" });
  await flushPromises();
});

it("ignores a probe that finishes after submission but checks a newly edited URL", async () => {
  const check = deferred<boolean>();
  const clone = deferred<{ path: string }>();
  mocks.cloneCheckUrl.mockReturnValueOnce(check.promise).mockResolvedValueOnce(true);
  mocks.cloneRun.mockReturnValue(clone.promise);
  const wrapper = mount(CloneDialog);
  await wrapper.get("#clone-url").setValue("https://example.test/one");
  await wrapper.get("#clone-directory").setValue("C:/qa");
  await vi.advanceTimersByTimeAsync(600);
  await submit(wrapper);
  clone.reject(new Error("clone error"));
  await flushPromises();
  check.resolve(false);
  await flushPromises();
  expect(wrapper.text()).not.toContain("clone.checkFailed");
  expect(wrapper.get('[role="alert"]').text()).toContain("clone error");
  await wrapper.get("#clone-url").setValue("https://example.test/two");
  await vi.advanceTimersByTimeAsync(600);
  expect(wrapper.text()).toContain("clone.found");
});

it("ignores stale URL checks and clears a scheduled check on unmount", async () => {
  const older = deferred<boolean>();
  const newer = deferred<boolean>();
  mocks.cloneCheckUrl.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
  const wrapper = mount(CloneDialog);
  await wrapper.get("#clone-url").setValue("https://example.test/old");
  await vi.advanceTimersByTimeAsync(600);
  await wrapper.get("#clone-url").setValue("https://example.test/new");
  await vi.advanceTimersByTimeAsync(600);
  newer.resolve(true);
  await flushPromises();
  older.resolve(false);
  await flushPromises();
  expect(wrapper.text()).toContain("clone.found");
  expect(wrapper.text()).not.toContain("clone.checkFailed");
  await wrapper.get("#clone-url").setValue("https://example.test/unused");
  wrapper.unmount();
  await vi.advanceTimersByTimeAsync(600);
  expect(mocks.cloneCheckUrl).toHaveBeenCalledTimes(2);
});

it("keeps cancellation failures visible and allows retrying the same attempt", async () => {
  const pending = deferred<{ path: string }>();
  mocks.cloneRun.mockReturnValue(pending.promise);
  mocks.jobCancel.mockRejectedValueOnce(new Error("cancel connection failed")).mockResolvedValue(true);
  const wrapper = await start();
  await cancelButton(wrapper).trigger("click");
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toContain("cancel connection failed");
  expect(mocks.close).not.toHaveBeenCalled();
  await cancelButton(wrapper).trigger("click");
  expect(mocks.jobCancel.mock.calls).toEqual([
    [mocks.cloneRun.mock.calls[0]![0].jobId],
    [mocks.cloneRun.mock.calls[0]![0].jobId],
  ]);
  pending.reject({ code: "cancelled" });
  await flushPromises();
  expect(mocks.close).toHaveBeenCalledWith(null, 23);
});

it("backs off pending cancellation and stops retries after an unmounted clone settles", async () => {
  const pending = deferred<{ path: string }>();
  mocks.cloneRun.mockReturnValue(pending.promise);
  mocks.jobCancel.mockResolvedValue(false);
  const wrapper = await start();
  wrapper.unmount();
  await flushPromises();
  await vi.advanceTimersByTimeAsync(2000);
  expect(mocks.jobCancel.mock.calls.length).toBeLessThanOrEqual(8);
  expect(mocks.jobCancel.mock.calls.length).toBeGreaterThan(1);
  pending.reject({ code: "cancelled" });
  await flushPromises();
  const count = mocks.jobCancel.mock.calls.length;
  await vi.advanceTimersByTimeAsync(5000);
  expect(mocks.jobCancel).toHaveBeenCalledTimes(count);
  expect(mocks.close).not.toHaveBeenCalled();
});

it("explains invalid shallow depths and re-enables a valid or full clone", async () => {
  const wrapper = mount(CloneDialog);
  await wrapper.get("#clone-url").setValue("https://host/repo.git");
  await wrapper.get("#clone-directory").setValue("C:/qa");
  const shallow = wrapper.get('input[type="checkbox"]');
  const field = wrapper.get('input[type="number"]');
  const startButton = wrapper.get<HTMLButtonElement>('button[type="submit"]');
  await shallow.setValue(true);
  for (const value of ["", "0", "1.5", "2147483648", "4294967296"]) {
    await field.setValue(value);
    expect(startButton.element.disabled).toBe(true);
    expect(field.attributes("aria-invalid")).toBe("true");
    expect(wrapper.get("#clone-depth-error").text()).toBe("clone.invalidDepth");
    await submit(wrapper);
    expect(mocks.cloneRun).not.toHaveBeenCalled();
  }
  await field.setValue("2147483647");
  expect(startButton.element.disabled).toBe(false);
  expect(wrapper.find("#clone-depth-error").exists()).toBe(false);
  await field.setValue("");
  await shallow.setValue(false);
  expect(startButton.element.disabled).toBe(false);
  expect(wrapper.find("#clone-depth-error").exists()).toBe(false);
  mocks.cloneRun.mockResolvedValue({ path: "C:/qa/repo" });
  await submit(wrapper);
  expect(mocks.cloneRun).toHaveBeenCalledWith(expect.objectContaining({ depth: null }));
});

it("honors the open-after checkbox and validates whole positive depths", async () => {
  mocks.cloneRun.mockResolvedValue({ path: "C:/qa/clone" });
  const wrapper = mount(CloneDialog);
  await wrapper.get("#clone-url").setValue("https://example.test/repo");
  await wrapper.get("#clone-directory").setValue("C:/qa/clone");
  const checkboxes = wrapper.findAll('input[type="checkbox"]');
  await checkboxes[0]!.setValue(true);
  await checkboxes[1]!.setValue(false);
  await wrapper.get("[data-recursive]").setValue(true);
  await wrapper.get('input[type="number"]').setValue(1.5);
  await submit(wrapper);
  expect(mocks.cloneRun).not.toHaveBeenCalled();
  await wrapper.get('input[type="number"]').setValue(2);
  await submit(wrapper);
  await flushPromises();
  expect(mocks.cloneRun.mock.calls[0]![0]).toMatchObject({ depth: 2, openAfter: false, recursive: true });
  expect(mocks.close).toHaveBeenCalledWith(null, 23);
});

it("does not treat composing Escape as a cancellation", async () => {
  const pending = deferred<{ path: string }>();
  mocks.cloneRun.mockReturnValue(pending.promise);
  const wrapper = await start();
  await wrapper.get("form").trigger("keydown", { key: "Escape", isComposing: true });
  expect(mocks.jobCancel).not.toHaveBeenCalled();
  await wrapper.get("form").trigger("keydown", { key: "Escape" });
  expect(mocks.jobCancel).toHaveBeenCalledTimes(1);
  pending.reject({ code: "cancelled" });
  await flushPromises();
});

it("creates a repository subfolder under the selected parent and submits a full clone by default", async () => {
  mocks.prompt.mockResolvedValue("E:\\IDEAproject");
  mocks.cloneRun.mockResolvedValue({ path: "E:\\IDEAproject\\diss" });
  const wrapper = mount(CloneDialog);
  await wrapper.get("#clone-url").setValue("https://git.example.test/xinding334/diss.git");
  await wrapper.findAll("button").find((button) => button.text() === "clone.browse")!.trigger("click");
  await flushPromises();
  expect(wrapper.get<HTMLInputElement>("#clone-directory").element.value).toBe("E:\\IDEAproject");
  expect(wrapper.get<HTMLInputElement>("#clone-folder-name").element.value).toBe("diss");
  await submit(wrapper);
  await flushPromises();
  expect(mocks.cloneRun).toHaveBeenCalledWith(expect.objectContaining({
    dir: "E:\\IDEAproject\\diss", depth: null, openAfter: true,
  }));
  expect(mocks.close).toHaveBeenCalledWith("E:\\IDEAproject\\diss", 23);
});

it("updates an inferred name after URL changes while preserving the chosen parent and custom name", async () => {
  const wrapper = mount(CloneDialog);
  await wrapper.get("#clone-directory").setValue("/projects");
  await wrapper.get("#clone-url").setValue("git@host:team/first.git");
  await wrapper.get("#clone-url").setValue("git@host:team/second.git");
  expect(wrapper.get<HTMLInputElement>("#clone-folder-name").element.value).toBe("second");
  expect(wrapper.get<HTMLInputElement>("#clone-directory").element.value).toBe("/projects");
  await wrapper.get("#clone-folder-name").setValue("my-work");
  await wrapper.get("#clone-url").setValue("https://host/third.git");
  expect(wrapper.get<HTMLInputElement>("#clone-folder-name").element.value).toBe("my-work");
});

it("reserves the same preview area for empty, long and invalid destinations", async () => {
  const wrapper = mount(CloneDialog);
  const preview = wrapper.get("#clone-destination");
  const folder = wrapper.get("#clone-folder-name");
  expect(folder.attributes("aria-describedby")).toBe("clone-destination");
  expect(preview.text()).toBe("");
  expect(preview.classes()).toEqual(expect.arrayContaining(["h-8", "leading-4", "overflow-y-auto"]));
  const parent = `C:/qa/${"nested directory/".repeat(12)}projects`;
  await wrapper.get("#clone-directory").setValue(parent);
  await wrapper.get("#clone-url").setValue("https://host/seed.git");
  expect(preview.attributes("title")).toBe(`${parent}/seed`);
  expect(preview.classes()).toContain("select-text");
  await folder.setValue("../outside");
  expect(preview.attributes("title")).toBeUndefined();
  expect(preview.text()).toBe("clone.invalidFolderName");
  expect(preview.classes()).toContain("text-destructive");
  await folder.setValue("");
  expect(preview.text()).toBe("");
  expect(preview.classes()).not.toContain("text-destructive");
  expect(preview.classes()).toContain("h-8");
});

it("never submits an invalid child name that could escape the parent directory", async () => {
  const wrapper = mount(CloneDialog);
  await wrapper.get("#clone-url").setValue("https://host/diss.git");
  await wrapper.get("#clone-directory").setValue("E:/IDEAproject");
  await wrapper.get("#clone-folder-name").setValue("../outside");
  expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(true);
  expect(wrapper.get("#clone-folder-name").attributes("aria-invalid")).toBe("true");
  await submit(wrapper);
  expect(mocks.cloneRun).not.toHaveBeenCalled();
});

it.each(["untouched", "focused", "cleared"])("respects a %s parent field when the default arrives", async (state) => {
  mocks.native.mockReturnValue(true);
  const home = deferred<string>();
  mocks.home.mockReturnValue(home.promise);
  const wrapper = mount(CloneDialog);
  const parent = wrapper.get<HTMLInputElement>("#clone-directory");
  if (state !== "untouched") await parent.trigger("focus");
  if (state === "cleared") {
    await parent.setValue("C:/edited");
    await parent.setValue("");
    await parent.trigger("blur");
  }
  home.resolve("C:/default");
  await flushPromises();
  expect(parent.element.value).toBe(state === "untouched" ? "C:/default" : "");
});

it.each([true, false])("handles a pending or failed directory picker and permits retry (native=%s)", async (native) => {
  mocks.native.mockReturnValue(native);
  const picker = native ? mocks.directoryPicker : mocks.prompt;
  const first = deferred<string | null>();
  picker.mockReturnValueOnce(first.promise).mockResolvedValueOnce(null).mockResolvedValueOnce("C:/chosen");
  const wrapper = mount(CloneDialog);
  await wrapper.get("#clone-url").setValue("https://host/project.git");
  const parent = wrapper.get<HTMLInputElement>("#clone-directory");
  await parent.setValue("C:/original");
  const browse = wrapper.findAll("button").find((b) => b.text() === "clone.browse")!;
  const submitButton = wrapper.get<HTMLButtonElement>('button[type="submit"]');
  await browse.trigger("click");
  await browse.trigger("click");
  await flushPromises();
  expect(picker).toHaveBeenCalledTimes(1);
  expect(browse.attributes("aria-busy")).toBe("true");
  expect(submitButton.element.disabled).toBe(true);
  await submit(wrapper);
  expect(mocks.cloneRun).not.toHaveBeenCalled();
  first.reject(new Error("Directory picker unavailable"));
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toContain("Directory picker unavailable");
  expect(parent.element.value).toBe("C:/original");
  expect(submitButton.element.disabled).toBe(false);
  await browse.trigger("click");
  await flushPromises();
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  expect(parent.element.value).toBe("C:/original");
  await browse.trigger("click");
  await flushPromises();
  expect(parent.element.value).toBe("C:/chosen");
});

it("treats the native directory picker as the parent and ignores a late home lookup", async () => {
  mocks.native.mockReturnValue(true);
  const home = deferred<string>();
  mocks.home.mockReturnValue(home.promise);
  mocks.directoryPicker.mockResolvedValue("E:\\IDEAproject");
  mocks.cloneRun.mockResolvedValue({ path: "E:\\IDEAproject\\diss" });
  const wrapper = mount(CloneDialog);
  await wrapper.get("#clone-url").setValue("https://host/diss.git");
  await wrapper.findAll("button").find((button) => button.text() === "clone.browse")!.trigger("click");
  await flushPromises();
  home.resolve("C:\\Users\\Tester\\");
  await flushPromises();
  expect(wrapper.get<HTMLInputElement>("#clone-directory").element.value).toBe("E:\\IDEAproject");
  await submit(wrapper);
  expect(mocks.cloneRun).toHaveBeenCalledWith(expect.objectContaining({ dir: "E:\\IDEAproject\\diss" }));
});

it("shows the current attempt's phase progress and gives cancelling priority", async () => {
  const pending = deferred<{ path: string }>();
  mocks.cloneRun.mockReturnValue(pending.promise);
  const wrapper = await start();
  const id = mocks.cloneRun.mock.calls[0]![0].jobId;
  const jobs = useJobsStore();
  jobs.running.push({ id: "other", title: "Clone", startedAt: 0, percent: 100 });
  await flushPromises();
  expect(wrapper.find("progress").exists()).toBe(false);
  jobs.running.push({ id, title: "Clone", startedAt: 0, message: "Receiving objects", percent: 0 });
  await flushPromises();
  expect(wrapper.get("progress").attributes("value")).toBe("0");
  expect(wrapper.text()).toContain("Receiving objects 0%");
  await cancelButton(wrapper).trigger("click");
  expect(wrapper.find("progress").exists()).toBe(false);
  pending.reject({ code: "cancelled" });
  await flushPromises();
});
