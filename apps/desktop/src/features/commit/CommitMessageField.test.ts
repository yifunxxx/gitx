import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import CommitMessageField from "./CommitMessageField.vue";
import { pathCompletionItems } from "./commitMessageCompletion";

const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => mounted.splice(0).forEach((wrapper) => wrapper.unmount()));

function composer(modelValue = "", loadCompletionAuthors?: () => Promise<readonly string[]> | readonly string[]) {
  const wrapper = mount(CommitMessageField, {
    attachTo: document.body,
    props: { modelValue, placeholder: "Message", ariaLabel: "Message", loadCompletionAuthors, completionPaths: ["src/Parser.ts", "tests/parser-fixture.ts"] },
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

const alice = "Alice Smith <alice@example.invalid>";
const bob = "Bob Jones <bob@example.invalid>";

it.each(["Co-authored-by", "Signed-off-by", "reviewed-by", "ACKED-BY", "Tested-by"])(
  "suggests an identity in %s and replaces only the current trailer line", async (key) => {
    const before = `Subject\n\n${key}:`;
    const end = " obsolete suffix\nChange-Id: abc";
    const { wrapper, field, view } = composer(before + end, () => [bob, alice, alice, "unusable"]);
    const insert = "  alice";
    view.dispatch({ changes: { from: before.length, insert }, selection: { anchor: before.length + insert.length }, userEvent: "input.type" });
    await vi.waitFor(() => expect(wrapper.get("[role=option][aria-selected=true]").text()).toBe(alice));
    expect(wrapper.findAll("[role=option]").map((option) => option.text())).toEqual([alice]);
    await field.trigger("keydown", { key: "Enter" });
    expect(view.state.doc.toString()).toBe(`${before} ${alice}\nChange-Id: abc`);
    expect(view.state.selection.main.head).toBe(before.length + alice.length + 1);
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(before + insert + end);
  },
);

it("uses the current trailer prefix if the author lookup resolves after more typing", async () => {
  let resolve!: (names: string[]) => void;
  const pending = new Promise<string[]>((done) => { resolve = done; });
  const lookup = vi.fn(() => pending);
  const { wrapper, view } = composer("Subject\n\nReviewed-by:", lookup);
  const type = (insert: string) => {
    const from = view.state.selection.main.head;
    view.dispatch({ changes: { from, insert }, selection: { anchor: from + insert.length }, userEvent: "input.type" });
  };
  type(" ");
  await vi.waitFor(() => expect(lookup).toHaveBeenCalled());
  type("bob");
  resolve([alice, bob]);
  await vi.waitFor(() => expect(wrapper.findAll("[role=option]").map((option) => option.text())).toEqual([bob]));
});

it("does not request authors for a mention in prose", async () => {
  const lookup = vi.fn(() => [alice, bob]);
  const { wrapper, field } = composer("Mention Co-authored-by: ali", lookup);
  await field.trigger("keydown", { key: " ", code: "Space", ctrlKey: true });
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(lookup).not.toHaveBeenCalled();
  expect(wrapper.find("[role=listbox]").exists()).toBe(false);
});
