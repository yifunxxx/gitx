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
