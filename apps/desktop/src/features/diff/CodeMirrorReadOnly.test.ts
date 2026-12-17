import { afterEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { deleteCharBackward } from "@codemirror/commands";
import CodeMirrorDiff from "./CodeMirrorDiff.vue";
import { buildCollapsedSides } from "./collapsedDiff";
vi.mock("vue-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

enableAutoUnmount(afterEach);

it.each(["left", "right", "unified"] as const)(
  "keeps the %s diff read-only through commands, input transactions and refreshes",
  async (side) => {
    const hunks = [
      {
        index: 0,
        header: "@@ -1 +1 @@",
        oldStart: 1,
        oldLines: 1,
        newStart: 1,
        newLines: 1,
        lines: ["-before", "+after"],
      },
    ];
    const wrapper = mount(CodeMirrorDiff, {
      props: { text: "before\nafter", hunks, side, paintKey: "read-only" },
      attachTo: document.body,
    });
    await flushPromises();
    const getEditor = () =>
      EditorView.findFromDOM(wrapper.get(".cm-editor").element as HTMLElement)!;
    let editor = getEditor();
    const original = editor.state.doc.toString();
    expect(editor.state.facet(EditorState.readOnly)).toBe(true);
    expect(editor.contentDOM.getAttribute("contenteditable")).toBe("false");
    expect(editor.contentDOM.getAttribute("aria-readonly")).toBe("true");

    // Reading, selecting and copying remain possible even though edits are rejected.
    editor.dispatch({ selection: { anchor: 0, head: original.length }, scrollIntoView: true });
    expect(
      editor.state.sliceDoc(editor.state.selection.main.from, editor.state.selection.main.to),
    ).toBe(original);
    expect(deleteCharBackward(editor)).toBe(false);
    for (const userEvent of ["input.type", "input.paste", "delete.cut", "input.drop"]) {
      editor.dispatch({ ...editor.state.replaceSelection("changed"), userEvent });
      expect(editor.state.doc.toString()).toBe(original);
    }
    editor.dispatch({ changes: { from: 0, to: original.length, insert: "command edit" } });
    expect(editor.state.doc.toString()).toBe(original);

    // Repository refreshes replace the preview and keep the new editor protected.
    await wrapper.setProps({
      text: "refreshed",
      hunks: [{ ...hunks[0]!, lines: ["-before", "+refreshed"] }],
    });
    await flushPromises();
    editor = getEditor();
    expect(editor.state.doc.toString()).toContain("refreshed");
    expect(editor.state.facet(EditorState.readOnly)).toBe(true);
    editor.dispatch({ changes: { from: 0, insert: "changed" } });
    expect(editor.state.doc.toString()).not.toContain("changed");
  },
);

it.each(["left", "right"] as const)(
  "maps replacement marks through omitted source lines and alignment padding on the %s",
  async (side) => {
    const hunks = [
      { index: 0, header: "@@ -12,1 +12,2 @@", oldStart: 12, oldLines: 1, newStart: 12, newLines: 2,
        lines: [" unchanged", "+insert only"] },
      { index: 1, header: "@@ -40 +41 @@", oldStart: 40, oldLines: 1, newStart: 41, newLines: 1,
        lines: ["-x=1; y=3", "+x=2; y=4"] },
    ];
    const collapsed = buildCollapsedSides(hunks)[side];
    const wrapper = mount(CodeMirrorDiff, {
      props: { text: collapsed.text, hunks, side, enableInline: true, changedLines: collapsed.changed, lineMap: collapsed.lineMap },
      attachTo: document.body,
    });
    await flushPromises();
    const replacement = wrapper.get(".cm-diff-replace");
    expect(replacement.text()).toBe(side === "left" ? "x=1; y=3" : "x=2; y=4");
    const marks = replacement.findAll(side === "left" ? ".cm-diff-word-delete" : ".cm-diff-word-insert");
    expect(marks.map((mark) => mark.text())).toEqual(side === "left" ? ["1", "3"] : ["2", "4"]);
    if (side === "right") {
      const inserted = wrapper.get(".cm-diff-insert");
      expect(inserted.text()).toBe("insert only");
      expect(inserted.find(".cm-diff-word-insert").exists()).toBe(false);
    }
    expect(wrapper.findAll(".cm-diff-replace")).toHaveLength(1);
  },
);
