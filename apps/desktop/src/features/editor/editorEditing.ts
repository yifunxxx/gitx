import type { Extension } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import {
  copyLineDown,
  copyLineUp,
  defaultKeymap,
  deleteLine,
  moveLineDown,
  moveLineUp,
  toggleComment,
} from "@codemirror/commands";
import { findActionIdByEvent } from "@/actions/keymap";
import { selectWordOrNextOccurrence, toggleLineComment } from "./editorSearch";
import { formatFileDocument } from "./editorFormatting";
import { foldFileCode, unfoldFileCode, foldAllFileCode, unfoldAllFileCode } from "./editorFolding";
import {
  copyFileLineDown,
  copyFileLineUp,
  deleteFileLine,
  moveFileLineDown,
  moveFileLineUp,
} from "./fileLineCommands";

const commands = {
  "Editor.SelectNextOccurrence": selectWordOrNextOccurrence,
  "Editor.ToggleLineComment": toggleLineComment,
  "Editor.MoveLineUp": moveFileLineUp,
  "Editor.MoveLineDown": moveFileLineDown,
  "Editor.CopyLineUp": copyFileLineUp,
  "Editor.CopyLineDown": copyFileLineDown,
  "Editor.DeleteLine": deleteFileLine,
  "Editor.FormatDocument": formatFileDocument,
  "Editor.Fold": foldFileCode,
  "Editor.Unfold": unfoldFileCode,
  "Editor.FoldAll": foldAllFileCode,
  "Editor.UnfoldAll": unfoldAllFileCode,
};
export type EditorEditingAction = keyof typeof commands;
type Target = { view: EditorView; path: () => string };
let active: Target | null = null;

// Remove CodeMirror's equivalent fallback bindings as well: disabling a
// registered command must not silently leave its built-in shortcut active.
const managed = new Set([
  moveLineUp,
  moveLineDown,
  copyLineUp,
  copyLineDown,
  deleteLine,
  toggleComment,
]);
export const fileDefaultKeymap = defaultKeymap.filter(
  (binding) => !binding.run || !managed.has(binding.run),
);

function available(id: EditorEditingAction, target: Target | null): target is Target {
  return (
    !!target?.view.dom.isConnected &&
    (id === "Editor.SelectNextOccurrence" ||
      id === "Editor.Fold" ||
      id === "Editor.Unfold" ||
      id === "Editor.FoldAll" ||
      id === "Editor.UnfoldAll" ||
      (!target.view.state.readOnly && target.view.state.facet(EditorView.editable)))
  );
}

export function canEditFile(id: EditorEditingAction): boolean {
  return available(id, active);
}

export function runFileEditorAction(id: EditorEditingAction): boolean {
  if (!available(id, active)) return false;
  return commands[id](active.view, active.path());
}

/** View-only callbacks are released with FileViewer's existing compartment. */
export function editorEditing(path: () => string): Extension {
  return ViewPlugin.define((view) => {
    const target = { view, path };
    const focus = () => {
      active = target;
    };
    const key = (event: KeyboardEvent) => {
      if (!(event.target instanceof Node) || !view.contentDOM.contains(event.target)) return;
      const id = findActionIdByEvent(event);
      if (!id || !Object.hasOwn(commands, id)) return;
      // Consume recognized commands even at a boundary or while read-only so
      // the same chord cannot fall through to an unrelated application action.
      event.preventDefault();
      event.stopPropagation();
      active = target;
      runFileEditorAction(id as EditorEditingAction);
    };
    view.dom.addEventListener("focusin", focus);
    view.dom.addEventListener("keydown", key, true);
    return {
      destroy() {
        view.dom.removeEventListener("focusin", focus);
        view.dom.removeEventListener("keydown", key, true);
        if (active === target) active = null;
      },
    };
  });
}
