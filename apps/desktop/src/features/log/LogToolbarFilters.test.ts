import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { nextTick, reactive } from "vue";
import type { LogFilters, RefEntry } from "@/lib/backend";
import LogToolbarFilters from "./LogToolbarFilters.vue";
import { branchArguments, dateBound, wordMatchIndices } from "./logFilterValues";

const m = vi.hoisted(() => ({
  ws: {} as { repoPath: string; repoId: string; isRepo: boolean; token: number; navigationToken(): number },
  branches: { refs: { local: [] as RefEntry[], remote: [] as RefEntry[] }, refresh: vi.fn() },
  backend: { logUsers: vi.fn(), fsReadDir: vi.fn() },
}));
vi.mock("@/stores/workspaceStore", () => ({ useWorkspaceStore: () => m.ws }));
vi.mock("@/stores/branchesStore", () => ({ useBranchesStore: () => m.branches }));
vi.mock("@/lib/backend", () => ({ getBackend: () => m.backend }));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
const branch = (name: string, remote = false) => ({
  name, fullName: `refs/${remote ? "remotes" : "heads"}/${name}`, kind: remote ? "remoteBranch" : "localBranch",
  isHead: name === "main", isFavorite: name === "feature/ui",
}) as RefEntry;
let widget: ReturnType<typeof mount<typeof LogToolbarFilters>>;
let filters: LogFilters;
beforeEach(() => {
  vi.resetAllMocks();
  m.ws = reactive({ repoPath: "A", repoId: "A", isRepo: true, token: 0, navigationToken() { return this.token; } });
  m.branches.refs.local = [branch("main"), branch("feature/ui"), branch("feature/parser")];
  m.branches.refs.remote = [branch("origin/main", true)];
  m.backend.logUsers.mockResolvedValue({ identities: ["Ann, User <ann+a@example.invalid>", "Bob <bob@example.invalid>"], email: "me@example.invalid" });
  m.backend.fsReadDir.mockImplementation(async ({ dir }) => dir ? [{ name: "Release Notes.md", path: "docs/Release Notes.md", kind: "file" }] : [{ name: "docs", path: "docs", kind: "directory" }]);
  filters = {};
  widget = mount(LogToolbarFilters, { attachTo: document.body, props: {
    filters, commits: [],
    onChange: (change: Partial<LogFilters>) => { filters = { ...filters, ...change }; void widget.setProps({ filters }); },
    onRestore: (snapshot: LogFilters) => { filters = snapshot; void widget.setProps({ filters }); },
  } });
});
afterEach(() => { widget.unmount(); document.body.replaceChildren(); });
async function open(kind: string) {
  await widget.get(`[data-log-filter-trigger="${kind}"]`).trigger("click");
  await flushPromises();
}
async function click(text: string) {
  const item = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find((el) => el.textContent?.trim() === text);
  expect(item, text).toBeDefined();
  item!.click();
  await flushPromises();
}
async function input(selector: string, value: string) {
  const field = document.querySelector<HTMLInputElement>(selector)!;
  expect(field, selector).not.toBeNull();
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await nextTick();
}
async function apply() {
  document.querySelector("#gitx-log-filter-editor")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await flushPromises();
}

it("selects local or remote references without mutating branches and expands combinations", async () => {
  await open("branch");
  expect(document.activeElement?.tagName).toBe("INPUT");
  const remoteGroup = [...document.querySelectorAll<HTMLButtonElement>(".branch-group")]
    .find((item) => item.textContent?.includes("branches.remote"));
  expect(remoteGroup).toBeDefined();
  remoteGroup!.click();
  await flushPromises();
  await click("origin/main");
  expect(filters.revisions).toEqual(["refs/remotes/origin/main"]);
  await open("branch");
  await click("log.filterSelect");
  const previous = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((item) => item.checked)!;
  previous.click();
  await input('input[placeholder="log.branchPlaceholder"]', "feature/*, -feature/parser, main..origin/main");
  await apply();
  expect(filters.revisions).toEqual(["refs/heads/feature/ui", "refs/heads/feature/parser", "refs/heads/main..refs/remotes/origin/main", "^refs/heads/feature/parser"]);
  expect(branchArguments(["no-match-*"], m.branches.refs.local)).toEqual(["HEAD", "^HEAD"]);
});


it("uses the wider IDEA-style branch picker with collapsible groups and boundary search", async () => {
  await open("branch");
  const panel = document.querySelector<HTMLElement>(".context-menu-panel")!;
  expect(panel.className).toContain("360px");
  expect(document.querySelector(".branch-group")?.getAttribute("aria-expanded")).toBe("false");
  expect(document.querySelector(".branch-select")).not.toBeNull();

  const localGroup = [...document.querySelectorAll<HTMLButtonElement>(".branch-group")]
    .find((item) => item.textContent?.includes("branches.local"));
  localGroup!.click();
  await flushPromises();
  expect(localGroup!.getAttribute("aria-expanded")).toBe("true");
  expect([...document.querySelectorAll(".branch-ref")].some((item) => item.textContent?.includes("feature/parser"))).toBe(true);

  await input('input[placeholder="branches.search"]', "fpa");
  expect([...document.querySelectorAll(".branch-ref")].some((item) => item.textContent?.includes("feature/parser"))).toBe(true);
  expect(document.querySelectorAll(".branch-match").length).toBeGreaterThan(0);
  await click("feature/parser");
  expect(filters.revisions).toEqual(["refs/heads/feature/parser"]);
  expect(wordMatchIndices("feature/parser", "fpa")).toEqual([0, 8, 9]);
  expect(wordMatchIndices("feature/parser", "missing")).toBeNull();
});

it("keeps the branch picker under its trigger in a short viewport", async () => {
  const trigger = widget.get('[data-log-filter-trigger="branch"]').element;
  const anchorY = window.innerHeight - 75;
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(new DOMRect(30, anchorY - 27, 70, 24));
  const panelHeight = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(400);
  try {
    await open("branch");
    const panel = document.querySelector<HTMLElement>(".context-menu-panel")!;
    expect(panel.style.top).toBe(`${anchorY}px`);
    expect(panel.style.maxHeight).toBe("65px");
    expect(panel.classList.contains("overflow-y-auto")).toBe(false);
    expect(panel.querySelector(".branch-list")?.contains(panel.querySelector(".branch-select"))).toBe(false);
    expect(panel.querySelector(".branch-list")?.contains(panel.querySelector(".branch-search"))).toBe(false);
  } finally {
    panelHeight.mockRestore();
  }
});

it("lets the branch list use the space below the trigger without a fixed 320px cap", async () => {
  const previousHeight = window.innerHeight;
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });
  const trigger = widget.get('[data-log-filter-trigger="branch"]').element;
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(new DOMRect(30, 80, 70, 24));
  const panelHeight = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(720);
  try {
    await open("branch");
    const panel = document.querySelector<HTMLElement>(".context-menu-panel")!;
    const list = panel.querySelector<HTMLElement>(".branch-list")!;
    expect(Number.parseFloat(panel.style.maxHeight)).toBeGreaterThan(320);
    expect(Number.parseFloat(panel.style.top) + Number.parseFloat(panel.style.maxHeight)).toBeLessThanOrEqual(890);
    // No fixed list cap — height comes from the panel's viewport maxHeight.
    expect(list.style.maxHeight).toBe("");
    expect(panel.classList.contains("overflow-y-auto")).toBe(false);
  } finally {
    panelHeight.mockRestore();
    Object.defineProperty(window, "innerHeight", { configurable: true, value: previousHeight });
  }
});

it("lets the path tree picker fill the space below the trigger instead of a short list", async () => {
  const previousHeight = window.innerHeight;
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });
  const trigger = widget.get('[data-log-filter-trigger="paths"]').element;
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(new DOMRect(200, 80, 70, 24));
  const panelHeight = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(120);
  try {
    await open("paths");
    await click("log.filterSelectTree");
    await flushPromises();
    const panel = document.querySelector<HTMLElement>(".context-menu-panel")!;
    const list = panel.querySelector<HTMLElement>(".option-list-fill")!;
    expect(panel.style.top).toBe("107px");
    expect(Number.parseFloat(panel.style.maxHeight)).toBeGreaterThan(230);
    expect(Number.parseFloat(panel.style.top) + Number.parseFloat(panel.style.maxHeight)).toBeLessThanOrEqual(890);
    expect(list).not.toBeNull();
    expect(list.classList.contains("option-list-fill")).toBe(true);
    expect(panel.classList.contains("overflow-y-auto")).toBe(false);
    expect(panel.querySelector(".filter-editor-fill")?.contains(panel.querySelector(".filter-editor-actions"))).toBe(true);
  } finally {
    panelHeight.mockRestore();
    Object.defineProperty(window, "innerHeight", { configurable: true, value: previousHeight });
  }
});

it("combines full-history authors, Me, inclusive dates and a lazy path tree, then restores the query", async () => {
  await open("user");
  await click("log.filterSelect");
  for (const item of [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]) {
    if (item.labels?.[0]?.textContent?.match(/log\.filterMe|Ann, User/)) item.click();
  }
  await apply();
  expect(filters.authors).toEqual(["<me@example.invalid>", "<ann+a@example.invalid>"]);
  await open("date");
  await click("log.last30d");
  expect(filters.since).toBe("30.days");
  await open("date");
  await click("log.filterSelect");
  await input('[name="after"]', "2024-01-02");
  await input('[name="before"]', "2024-01-01");
  await apply();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("log.invalidDateRange");
  await input('[name="before"]', "2024-01-02");
  await apply();
  expect(filters.since).toBe(dateBound("2024-01-02", false));
  expect(filters.until).toBe(dateBound("2024-01-02", true));
  await open("paths");
  await click("log.filterSelectTree");
  expect(m.backend.fsReadDir).toHaveBeenCalledTimes(1);
  document.querySelector<HTMLButtonElement>('button[aria-label="docs"]')!.click();
  await flushPromises();
  expect(m.backend.fsReadDir).toHaveBeenCalledWith(expect.objectContaining({ folderPath: "A", dir: "docs" }));
  const file = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((item) => item.labels?.[0]?.textContent?.includes("Release Notes"))!;
  file.click();
  await apply();
  expect(filters.paths).toEqual(["docs/Release Notes.md"]);
  const combined = { ...filters };
  await widget.get('.filter-clear').trigger("click");
  expect(filters.authors).toEqual([]);
  await widget.get('.filter-recent').trigger("click");
  await flushPromises();
  const saved = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => item.textContent?.includes("<ann+a@example.invalid>") && item.textContent.includes("Release Notes.md"));
  expect(saved).toBeDefined();
  saved!.click();
  await flushPromises();
  expect(filters).toEqual(combined);
});

it("does not use a late authors response for another repository", async () => {
  let done!: (value: { identities: string[]; email: string }) => void;
  m.backend.logUsers.mockReturnValueOnce(new Promise((resolve) => { done = resolve; }));
  await open("user");
  m.ws.repoPath = "B";
  await nextTick();
  done({ identities: ["Old repository <old@example.invalid>"], email: "old@example.invalid" });
  await flushPromises();
  await open("user");
  expect(document.body.textContent).not.toContain("Old repository");
  expect(document.body.textContent).toContain("Ann, User");
});
