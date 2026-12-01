import {
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type Extension,
  type Text,
} from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import { forceParsing, indentRange, language } from "@codemirror/language";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { sourceText } from "@/components/common/preservedText";
import { cancellableWait } from "@/lib/cancellableWait";
import { awaitEditorLanguage } from "./editorFolding";
import type { FormattingRequest, FormattingResponse } from "./documentFormatting.worker";

export type FormattingStatus = { busy: boolean; error?: string; unsupported?: boolean };
type Options = { path: () => string; onStatus: (status: FormattingStatus) => void };
type Request = {
  doc: Text;
  selection: EditorSelection;
  path: string;
  worker?: Worker;
  cancel?: () => void;
  timer?: ReturnType<typeof setTimeout>;
  resume?: () => void;
};

const controllers = new WeakMap<EditorView, FormattingController>();

function editable(view: EditorView) {
  return !view.state.readOnly && view.state.facet(EditorView.editable);
}

function documentChanges(state: EditorState, formatted: string) {
  const insert = state.toText(formatted);
  if (insert.eq(state.doc)) return null;
  return {
    changes: { from: 0, to: state.doc.length, insert },
    // A whole-document replacement otherwise maps every cursor to EOF.
    selection: EditorSelection.create(
      state.selection.ranges.map((range) =>
        EditorSelection.range(
          Math.min(range.anchor, insert.length),
          Math.min(range.head, insert.length),
        ),
      ),
      state.selection.mainIndex,
    ),
  };
}

function indentationChanges(state: EditorState) {
  const changes = indentRange(state, 0, state.doc.length);
  if (state.doc.sliceString(0, 1) !== "\uFEFF") return changes;
  // indentRange treats a leading BOM as whitespace. Preserve the source marker.
  const specs: ChangeSpec[] = [];
  changes.iterChanges((from, to, _newFrom, _newTo, insert) => {
    specs.push({ from, to, insert: from === 0 && to > 0 ? "\uFEFF" + insert.toString() : insert });
  });
  return state.changes(specs);
}

class FormattingController {
  private alive = true;
  private pending: Request | null = null;
  private feedback = false;
  private path: string;

  constructor(
    readonly view: EditorView,
    readonly options: Options,
  ) {
    this.path = options.path();
    controllers.set(view, this);
  }

  private current(request: Request) {
    return (
      this.alive &&
      this.pending === request &&
      editable(this.view) &&
      this.view.state.doc === request.doc &&
      this.view.state.selection.eq(request.selection) &&
      this.options.path() === request.path
    );
  }

  update(update: ViewUpdate) {
    const path = this.options.path();
    const changedPath = this.path !== path;
    this.path = path;
    if (this.pending && !this.current(this.pending)) this.finish(this.pending);
    else if (
      this.feedback &&
      (update.docChanged || update.selectionSet || changedPath || !editable(this.view))
    )
      this.status({ busy: false });
  }

  private status(status: FormattingStatus) {
    this.feedback = !!status.error || !!status.unsupported;
    this.options.onStatus(status);
  }

  private stopWorker(request: Request) {
    if (!request.worker) return;
    request.worker.onmessage = null;
    request.worker.onerror = null;
    request.worker.onmessageerror = null;
    request.worker.terminate();
    request.worker = undefined;
  }

  private finish(request: Request, result: FormattingStatus = { busy: false }) {
    this.stopWorker(request);
    request.cancel?.();
    request.cancel = undefined;
    if (request.timer !== undefined) clearTimeout(request.timer);
    request.timer = undefined;
    request.resume?.();
    request.resume = undefined;
    if (this.pending !== request) return;
    this.pending = null;
    if (this.alive) this.status(result);
  }

  private apply(request: Request, formatted: string) {
    if (!this.current(request)) {
      this.finish(request);
      return;
    }
    const transaction = documentChanges(this.view.state, formatted);
    this.finish(request);
    if (transaction)
      this.view.dispatch({
        ...transaction,
        annotations: isolateHistory.of("full"),
        userEvent: "input.format",
      });
  }

  private pause(request: Request) {
    return new Promise<void>((resolve) => {
      request.resume = resolve;
      request.timer = setTimeout(() => {
        request.timer = undefined;
        request.resume = undefined;
        resolve();
      }, 0);
    });
  }

  private async indent(request: Request) {
    try {
      const waiting = cancellableWait(awaitEditorLanguage(this.view));
      request.cancel = waiting.cancel;
      const ready = await waiting.result;
      request.cancel = undefined;
      if (ready.cancelled || !this.current(request)) return;
      if (!ready.value || !this.view.state.facet(language)) {
        this.finish(request, { busy: false, unsupported: true });
        return;
      }
      while (!forceParsing(this.view, request.doc.length, 12)) {
        await this.pause(request);
        if (!this.current(request)) return;
      }
      if (!this.current(request)) return;
      const changes = indentationChanges(this.view.state);
      this.finish(request);
      if (!changes.empty)
        this.view.dispatch({
          changes,
          annotations: isolateHistory.of("full"),
          userEvent: "input.format",
        });
    } catch (reason) {
      if (this.current(request))
        this.finish(request, {
          busy: false,
          error: reason instanceof Error ? reason.message : String(reason),
        });
    } finally {
      if (this.pending === request) this.finish(request);
    }
  }

  format() {
    if (!this.alive || !this.view.dom.isConnected || !editable(this.view)) return false;
    if (this.pending) return true;
    const request: Request = {
      doc: this.view.state.doc,
      selection: this.view.state.selection,
      path: this.options.path(),
    };
    this.pending = request;
    this.status({ busy: true });
    try {
      const worker = new Worker(new URL("./documentFormatting.worker.ts", import.meta.url), {
        type: "module",
      });
      request.worker = worker;
      worker.onmessage = ({ data }: MessageEvent<FormattingResponse>) => {
        if (!this.current(request)) {
          this.finish(request);
          return;
        }
        this.stopWorker(request);
        if ("error" in data) this.finish(request, { busy: false, error: data.error });
        else if (data.text === null) void this.indent(request);
        else this.apply(request, data.text);
      };
      worker.onerror = (event) => {
        event.preventDefault();
        if (this.current(request))
          this.finish(request, { busy: false, error: event.message || "Formatter worker failed" });
        else this.finish(request);
      };
      worker.onmessageerror = () => {
        if (this.current(request))
          this.finish(request, { busy: false, error: "Unable to read formatter result" });
        else this.finish(request);
      };
      const payload: FormattingRequest = { text: sourceText(this.view.state), path: request.path };
      worker.postMessage(payload);
    } catch (reason) {
      this.finish(request, {
        busy: false,
        error: reason instanceof Error ? reason.message : String(reason),
      });
    }
    return true;
  }

  cancel() {
    if (this.pending) this.finish(this.pending);
  }

  destroy() {
    this.alive = false;
    if (this.pending) this.finish(this.pending);
    controllers.delete(this.view);
  }
}

export function editorFormatting(options: Options): Extension {
  return ViewPlugin.define((view) => new FormattingController(view, options));
}

export function formatFileDocument(view: EditorView): boolean {
  return controllers.get(view)?.format() ?? false;
}

export function cancelFileFormatting(view: EditorView): void {
  controllers.get(view)?.cancel();
}
