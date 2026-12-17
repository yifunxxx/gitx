import { expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import type { FileChange } from "@/lib/backend";
import CommitChangeSummary from "./CommitChangeSummary.vue";
import { countCommitChanges } from "./commitChangeSummary";

vi.mock("vue-i18n", () => ({
  useI18n: () => ({
    t: (key: string, values?: { count: number }) => `${key}${values ? ` ${values.count}` : ""}`,
  }),
}));
const file = (path: string, kind: FileChange["kind"]): FileChange => ({
  path,
  origPath: null,
  indexStatus: kind === "untracked" ? "?" : kind === "ignored" ? "!" : "M",
  worktreeStatus: kind === "untracked" ? "?" : kind === "ignored" ? "!" : "M",
  kind,
});

it("shows colored counts and stays absent for an empty selection", async () => {
  const wrapper = mount(CommitChangeSummary, {
    props: { files: [file("new", "untracked"), file("edit", "modified")] },
  });
  expect(wrapper.text()).toContain("commit.statusAdded 1");
  expect(wrapper.text()).toContain("commit.statusModified 1");
  expect(wrapper.find("[data-commit-change-summary]").attributes("title")).toContain(
    "commit.statusAdded",
  );
  await wrapper.setProps({ files: [] });
  expect(wrapper.find("[data-commit-change-summary]").exists()).toBe(false);
});

it("distinguishes added from unversioned while skipping ignored files", () => {
  expect(
    countCommitChanges([
      file("new", "added"),
      file("draft", "untracked"),
      file("edit", "modified"),
      file("vendor", "ignored"),
    ]),
  ).toEqual({ added: 1, unversioned: 1, modified: 1, deleted: 0 });
});
