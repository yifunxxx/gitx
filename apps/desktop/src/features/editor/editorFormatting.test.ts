import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Compartment, EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { redo, undo, undoDepth } from "@codemirror/commands";
import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { createFileEditorState, fileViewConfig } from "@/features/file/fileEditorState";
import { sourceText } from "@/components/common/preservedText";
import { editorFolding } from "./editorFolding";
import {
  editorFormatting,
  formatFileDocument,
  cancelFileFormatting,
  type FormattingStatus,
} from "./editorFormatting";
import type { FormattingRequest, FormattingResponse } from "./documentFormatting.worker";

class WorkerDouble {
  static instances: WorkerDouble[] = [];
  onmessage: ((event: MessageEvent<FormattingResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage = vi.fn<(payload: FormattingRequest) => void>();
  terminate = vi.fn();
  constructor(
    readonly url: URL,
    readonly options: WorkerOptions,
  ) {
    WorkerDouble.instances.push(this);
  }
  reply(data: FormattingResponse) {
    this.onmessage?.({ data } as MessageEvent<FormattingResponse>);
  }
}

const views: EditorView[] = [];
beforeEach(() => {
  WorkerDouble.instances = [];
  vi.stubGlobal("Worker", WorkerDouble);
});
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function editor(text = '{"a":1}', filename = "sample.json", folding = false) {
  let path = filename;
  const statuses: FormattingStatus[] = [];
  const editability = new Compartment();
  const options = {
    path: () => path,
    onStatus: (status: FormattingStatus) => statuses.push(status),
  };
  const view = new EditorView({
    parent: document.body,
    state: createFileEditorState(text).update({
      effects: fileViewConfig.reconfigure([
        editorFormatting(options),
        folding ? editorFolding({ path: () => path }) : [],
        editability.of([]),
      ]),
    }).state,
  });
  views.push(view);
  return {
    view,
    statuses,
    rename(name: string, dispatch = true) {
      path = name;
      if (dispatch) view.dispatch({});
    },
    lock() {
      view.dispatch({
        effects: editability.reconfigure([
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
        ]),
      });
    },
    unlock() {
      view.dispatch({ effects: editability.reconfigure([]) });
    },
  };
}
function latestWorker() {
  return WorkerDouble.instances.at(-1)!;
}
async function finished(statuses: FormattingStatus[]) {
  await vi.waitFor(() => expect(statuses.at(-1)?.busy).toBe(false));
}

it("formats through a module worker and isolates the operation from adjacent typing history", () => {
  const { view, statuses } = editor();
  view.dispatch({ changes: { from: 5, to: 6, insert: "2" }, userEvent: "input.type" });
  expect(formatFileDocument(view)).toBe(true);
  const worker = latestWorker();
  expect(worker.options).toEqual({ type: "module" });
  expect(worker.url.pathname).toContain("documentFormatting.worker.ts");
  expect(worker.postMessage).toHaveBeenCalledWith({ text: '{"a":2}', path: "sample.json" });
  expect(statuses.at(-1)).toEqual({ busy: true });
  worker.reply({ text: '{\n  "a": 2\n}' });
  expect(sourceText(view.state)).toBe('{\n  "a": 2\n}');
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(worker.onmessage).toBeNull();
  expect(statuses.at(-1)).toEqual({ busy: false });
  expect(undoDepth(view.state)).toBe(2);
  expect(undo(view)).toBe(true);
  expect(sourceText(view.state)).toBe('{"a":2}');
  expect(undo(view)).toBe(true);
  expect(sourceText(view.state)).toBe('{"a":1}');
  expect(redo(view)).toBe(true);
  expect(redo(view)).toBe(true);
  expect(sourceText(view.state)).toBe('{\n  "a": 2\n}');
});

it("preserves BOM, source line endings and every original mixed separator on undo", () => {
  const original = '\uFEFF{\r\n"a":1,\r"b":2\n}\r\n';
  const { view } = editor(original);
  formatFileDocument(view);
  expect(latestWorker().postMessage).toHaveBeenCalledWith({ text: original, path: "sample.json" });
  latestWorker().reply({ text: '\uFEFF{\r\n  "a": 1,\r\n  "b": 2\r\n}\r\n' });
  expect(sourceText(view.state)).toBe('\uFEFF{\r\n  "a": 1,\r\n  "b": 2\r\n}\r\n');
  undo(view);
  expect(sourceText(view.state)).toBe(original);
});

it("preserves multiple selections without moving every cursor to EOF", () => {
  const { view } = editor();
  view.dispatch({
    selection: EditorSelection.create([EditorSelection.cursor(2), EditorSelection.range(5, 7)], 1),
  });
  const selection = view.state.selection;
  formatFileDocument(view);
  latestWorker().reply({ text: '{\n  "a": 1\n}' });
  expect(view.state.selection.eq(selection)).toBe(true);
  undo(view);
  expect(view.state.selection.eq(selection)).toBe(true);
});

it("does not create a history entry for unchanged formatted text", () => {
  const { view } = editor();
  formatFileDocument(view);
  latestWorker().reply({ text: '{"a":1}' });
  expect(undoDepth(view.state)).toBe(0);
});

it("does not start a second formatter while a request is pending", () => {
  const { view, statuses } = editor();
  expect(formatFileDocument(view)).toBe(true);
  expect(formatFileDocument(view)).toBe(true);
  expect(WorkerDouble.instances).toHaveLength(1);
  expect(statuses).toEqual([{ busy: true }]);
});

it("cancels from the status button and allows a fresh request", () => {
  const { view, statuses } = editor();
  formatFileDocument(view);
  const worker = latestWorker();
  cancelFileFormatting(view);
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(statuses.at(-1)).toEqual({ busy: false });
  expect(formatFileDocument(view)).toBe(true);
  expect(WorkerDouble.instances).toHaveLength(2);
});

it.each(["document", "selection", "path", "lock", "destroy"])(
  "cancels %s changes and rejects a callback captured before cancellation",
  (change) => {
    const fixture = editor();
    const { view, statuses } = fixture;
    formatFileDocument(view);
    const worker = latestWorker();
    const late = worker.onmessage!;
    if (change === "document") view.dispatch({ changes: { from: 5, to: 6, insert: "3" } });
    if (change === "selection") view.dispatch({ selection: { anchor: 2 } });
    if (change === "path") fixture.rename("other.json");
    if (change === "lock") fixture.lock();
    if (change === "destroy") view.destroy();
    const text = view.state.doc.toString();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(worker.onmessage).toBeNull();
    expect(worker.onerror).toBeNull();
    late({ data: { text: "old formatted content" } } as MessageEvent<FormattingResponse>);
    expect(view.state.doc.toString()).toBe(text);
    if (change !== "destroy") expect(statuses.at(-1)).toEqual({ busy: false });
  },
);

it("rechecks a filename changed without an editor transaction", () => {
  const fixture = editor();
  formatFileDocument(fixture.view);
  fixture.rename("other.json", false);
  latestWorker().reply({ text: "obsolete" });
  expect(fixture.view.state.doc.toString()).toBe('{"a":1}');
  expect(fixture.statuses.at(-1)).toEqual({ busy: false });
});

it("leaves a newer request running when an older worker calls back", () => {
  const { view, statuses } = editor();
  formatFileDocument(view);
  const stale = latestWorker().onmessage!;
  view.dispatch({ selection: { anchor: 1 } });
  formatFileDocument(view);
  const current = latestWorker();
  stale({ data: { error: "old error" } } as MessageEvent<FormattingResponse>);
  expect(current.terminate).not.toHaveBeenCalled();
  expect(statuses.at(-1)).toEqual({ busy: true });
  current.reply({ text: '{\n  "a": 1\n}' });
  expect(view.state.doc.toString()).toBe('{\n  "a": 1\n}');
});

it("refuses read-only and detached editors and resumes after a temporary restore lock", () => {
  const fixture = editor();
  fixture.lock();
  expect(formatFileDocument(fixture.view)).toBe(false);
  expect(WorkerDouble.instances).toHaveLength(0);
  fixture.unlock();
  expect(formatFileDocument(fixture.view)).toBe(true);
  latestWorker().reply({ text: '{"a":1}' });
  fixture.view.dom.remove();
  expect(formatFileDocument(fixture.view)).toBe(false);
});

it("reports syntax errors without changing content and allows retry", () => {
  const { view, statuses } = editor();
  formatFileDocument(view);
  latestWorker().reply({ error: "Invalid JSON on line 1" });
  expect(view.state.doc.toString()).toBe('{"a":1}');
  expect(undoDepth(view.state)).toBe(0);
  expect(statuses.at(-1)).toEqual({ busy: false, error: "Invalid JSON on line 1" });
  expect(formatFileDocument(view)).toBe(true);
  latestWorker().reply({ text: '{\n  "a": 1\n}' });
  expect(statuses.at(-1)).toEqual({ busy: false });
});

it.each(["load", "message"])("cleans up worker %s failures", (kind) => {
  const { view, statuses } = editor();
  formatFileDocument(view);
  const worker = latestWorker();
  if (kind === "load")
    worker.onerror!(new ErrorEvent("error", { message: "Chunk unavailable", cancelable: true }));
  else worker.onmessageerror!();
  expect(statuses.at(-1)?.error).toBeTruthy();
  expect(statuses.at(-1)?.busy).toBe(false);
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(view.state.doc.toString()).toBe('{"a":1}');
});

it("reports worker construction failures and retains the document", () => {
  vi.stubGlobal(
    "Worker",
    class {
      constructor() {
        throw new Error("Workers disabled");
      }
    },
  );
  const { view, statuses } = editor();
  expect(formatFileDocument(view)).toBe(true);
  expect(statuses.at(-1)).toEqual({ busy: false, error: "Workers disabled" });
  expect(view.state.doc.toString()).toBe('{"a":1}');
});

it("clears obsolete error feedback when the user edits", () => {
  const { view, statuses } = editor();
  formatFileDocument(view);
  latestWorker().reply({ error: "Invalid JSON" });
  view.dispatch({ changes: { from: 5, to: 6, insert: "4" } });
  expect(statuses.at(-1)).toEqual({ busy: false });
});

it("leaves unsupported plain text and its indentation unchanged", async () => {
  const text = "  heading\n    ordinary prose\n  footer";
  const { view, statuses } = editor(text, "notes.txt", true);
  formatFileDocument(view);
  latestWorker().reply({ text: null });
  await finished(statuses);
  expect(statuses.at(-1)).toEqual({ busy: false, unsupported: true });
  expect(view.state.doc.toString()).toBe(text);
  expect(undoDepth(view.state)).toBe(0);
});

it("uses loaded Rust grammar for indentation, preserves BOM and undoes once", async () => {
  const text = '\uFEFFfn main() {\r\nprintln!("hello");\r\n}\r\n';
  const { view, statuses } = editor(text, "main.rs", true);
  formatFileDocument(view);
  latestWorker().reply({ text: null });
  await finished(statuses);
  expect(statuses.at(-1)).toEqual({ busy: false });
  expect(sourceText(view.state)).toBe('\uFEFFfn main() {\r\n  println!("hello");\r\n}\r\n');
  expect(undoDepth(view.state)).toBe(1);
  undo(view);
  expect(sourceText(view.state)).toBe(text);
});

it("cancels while the fallback grammar is loading", async () => {
  const description = LanguageDescription.matchFilename(languages, "main.java")!;
  let release!: (support: Awaited<ReturnType<typeof description.load>>) => void;
  const original = description.load.bind(description);
  const support = await original();
  vi.spyOn(description, "load").mockImplementation(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const { view, statuses } = editor("class A {\nvoid f() {}\n}", "main.java", true);
  formatFileDocument(view);
  latestWorker().reply({ text: null });
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));
  view.dispatch({ selection: { anchor: 2 } });
  expect(statuses.at(-1)).toEqual({ busy: false });
  release(support);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(view.state.doc.toString()).toBe("class A {\nvoid f() {}\n}");
  expect(undoDepth(view.state)).toBe(0);
});
