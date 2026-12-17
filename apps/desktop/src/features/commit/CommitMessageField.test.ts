import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import CommitMessageField from "./CommitMessageField.vue";
import { pathCompletionItems } from "./commitPathCompletion";

const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => mounted.splice(0).forEach((wrapper) => wrapper.unmount()));

function composer(modelValue = "") {
  const wrapper = mount(CommitMessageField, {
    attachTo: document.body,
    props: { modelValue, placeholder: "Message", ariaLabel: "Message", completionPaths: ["src/Parser.ts", "tests/parser-fixture.ts"] },
  });
  mounted.push(wrapper);
  const field = wrapper.get<HTMLElement>(".cm-content");
  const view = EditorView.findFromDOM(field.element)!;
  view.dispatch({ selection: EditorSelection.cursor(modelValue.length) });
  return { wrapper, field, view };
}

it("limits automatic results to basename prefixes and allows explicit Git paths", () => {
  const paths = ["src/Parser.ts", "tests/Parser.ts", "tests/parser-fixture.ts", "src/界面控件样式.css"];
  expect(pathCompletionItems(paths, "pars", false)).toEqual([]);
  expect(pathCompletionItems(paths, "parse", false).map(({ label }) => label)).toEqual(["parser-fixture.ts", "Parser.ts"]);
  expect(pathCompletionItems(paths, "src/p", true).map(({ label }) => label)).toEqual(["src/Parser.ts"]);
  expect(pathCompletionItems(paths, "界面控件样", false)[0]?.label).toBe("界面控件样式.css");
  expect(pathCompletionItems(paths, "PF", true)[0]?.match).toEqual([6, 13]);
});

it("completes an explicit path beneath the caret and undoes the replacement as one edit", async () => {
  const { wrapper, field, view } = composer("Adjust src/p");
  await field.trigger("keydown", { key: " ", code: "Space", ctrlKey: true });
  await vi.waitFor(() => expect(wrapper.get("[role=option][aria-selected=true]").text()).toBe("src/Parser.ts"));
  await field.trigger("keydown", { key: "Tab" });
  expect(view.state.doc.toString()).toBe("Adjust src/Parser.ts");
  expect(wrapper.emitted("submit")).toBeUndefined();
  expect(undo(view)).toBe(true);
  expect(view.state.doc.toString()).toBe("Adjust src/p");
});

it("keeps Enter available to enter a newline until an automatic suggestion is selected", async () => {
  const { wrapper, field, view } = composer();
  view.dispatch({ changes: { from: 0, insert: "Parse" }, selection: { anchor: 5 }, userEvent: "input.type" });
  await vi.waitFor(() => expect(wrapper.findAll("[role=option]")).toHaveLength(2));
  expect(wrapper.find("[role=option][aria-selected=true]").exists()).toBe(false);
  await field.trigger("keydown", { key: "Enter" });
  expect(view.state.doc.toString()).toBe("Parse\n");
  view.dispatch({ changes: { from: 6, insert: "Parse" }, selection: { anchor: 11 }, userEvent: "input.type" });
  await vi.waitFor(() => expect(wrapper.findAll("[role=option]")).toHaveLength(2));
  await field.trigger("keydown", { key: "ArrowUp" });
  await field.trigger("keydown", { key: "Enter" });
  expect(view.state.doc.toString()).toBe("Parse\nParser.ts");
});

it("dismisses stale paths on repository changes and leaves the submit shortcut intact", async () => {
  const { wrapper, field } = composer();
  await field.trigger("keydown", { key: " ", code: "Space", ctrlKey: true });
  await vi.waitFor(() => expect(wrapper.findAll("[role=option]")).toHaveLength(2));
  await wrapper.setProps({ completionScope: "another-repository", completionPaths: [] });
  expect(wrapper.find("[role=listbox]").exists()).toBe(false);
  await field.trigger("keydown", { key: "Enter", ctrlKey: true, altKey: true });
  expect(wrapper.emitted("submit")).toEqual([[true]]);
});
