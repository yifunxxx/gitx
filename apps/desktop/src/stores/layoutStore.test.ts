import { beforeEach, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useLayoutStore } from "./layoutStore";

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

it("persists tool placements, hidden tools, labels and independent side widths", async () => {
  const layout = useLayoutStore();
  layout.moveTool("commit", "rightBottom");
  layout.moveTool("git", "rightTop");
  layout.hideTool("file");
  layout.showToolNames = true;
  layout.rightSize = 34;
  await Promise.resolve();
  const persisted = JSON.parse(localStorage.getItem("gitx.layout.v1")!);
  expect(persisted.toolDock).toMatchObject({ commit: "rightBottom", git: "rightTop" });
  expect(persisted.hiddenTools).toContain("file");
  expect(persisted.showToolNames).toBe(true);
  expect(persisted.rightSize).toBe(34);
});

it("restores placements defensively and resets a hidden tool layout", async () => {
  localStorage.setItem(
    "gitx.layout.v1",
    JSON.stringify({
      toolDock: { commit: "rightTop", git: "invalid", file: "bottomRight" },
      hiddenTools: ["commit", "unknown"],
      rightSize: 99,
      showToolNames: true,
    }),
  );
  const layout = useLayoutStore();
  expect(layout.toolDock).toMatchObject({
    commit: "rightTop",
    git: "bottomLeft",
    file: "bottomRight",
  });
  expect(layout.hiddenTools).toEqual(["commit"]);
  expect(layout.rightSize).toBe(28);
  layout.resetToolDock();
  expect(layout.hiddenTools).toEqual([]);
  expect(layout.showToolNames).toBe(false);
});

it("opens upgraded repositories on history, preserving the user's classic dock", async () => {
  localStorage.setItem("gitx.layout.v1", JSON.stringify({
    leftSize: 43, bottomSize: 46, activeLeftTab: "file", bottomOpen: false, leftOpen: true,
    toolDock: { git: "rightTop" }, hiddenTools: ["git"],
  }));
  const layout = useLayoutStore();
  expect(layout.classic).toBe(false);
  layout.switchWorkspace(true);
  expect(layout.repositoryPage).toBe("history");
  expect(layout.leftOpen).toBe(false);
  layout.showLeftTab("commit");
  layout.leftSize = 35;
  layout.bottomSize = 25;
  layout.navWidth = 223;
  layout.classic = true;
  layout.switchWorkspace(false);
  await Promise.resolve();
  expect(layout).toMatchObject({ leftSize: 43, bottomSize: 46, activeLeftTab: "file", bottomOpen: false });
  setActivePinia(createPinia());
  expect(useLayoutStore()).toMatchObject({
    classic: true, leftSize: 43, navWidth: 223, toolDock: { git: "rightTop" }, hiddenTools: ["git"],
  });
});

it("does not leave a hidden file active for Save and can reopen the same editor kind", () => {
  const layout = useLayoutStore();
  layout.switchWorkspace(true);
  layout.activeEditorKind = "file";
  expect(layout.repositoryPage).toBe("review");
  layout.showHistory();
  expect(layout.activeEditorKind).toBe("welcome");
  layout.activeEditorKind = "file";
  expect(layout.activeEditorKind).toBe("file");
  expect(layout.repositoryPage).toBe("review");
  layout.activeEditorKind = "welcome";
  expect(layout.repositoryPage).toBe("history");
});

it("keeps Changes visible for preview, close and auxiliary panels, including after float mode", () => {
  const layout = useLayoutStore();
  layout.commitTwMode = "float";
  layout.switchWorkspace(true);
  layout.showLeftTab("commit");
  layout.activeEditorKind = "diff";
  layout.activeEditorKind = "welcome";
  expect(layout).toMatchObject({ repositoryPage: "commit", leftOpen: true });
  layout.togglePanel("terminal");
  expect(layout.bottomOpen).toBe(true);
  layout.bottomMaximized = true;
  layout.togglePanel("terminal");
  expect(layout).toMatchObject({ bottomOpen: false, bottomMaximized: false, repositoryPage: "commit" });
  layout.showSavedChanges("stash", true);
  expect(layout.commitContent).toBe("combined");
  layout.showTool("git");
  expect(layout.repositoryPage).toBe("history");
});
