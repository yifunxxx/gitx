import { registerAction } from "../registry";
import { canEditFile, runFileEditorAction } from "@/features/editor/editorEditing";

export function registerEditorEditingActions() {
  registerAction({
    id: "Editor.FormatDocument",
    title: "Format Document",
    titleKey: "editor.formatDocument",
    scope: "editor",
    shortcutContext: "file-editor",
    defaultShortcuts: { mac: ["mod+alt+l"], win: ["mod+alt+l"], linux: ["mod+alt+l"] },
    enabled: () => canEditFile("Editor.FormatDocument"),
    async run() {
      runFileEditorAction("Editor.FormatDocument");
    },
  });
  registerAction({
    id: "Editor.Fold",
    title: "Fold Code Block",
    titleKey: "editor.fold",
    scope: "editor",
    shortcutContext: "file-editor",
    defaultShortcuts: { mac: ["mod+-"], win: ["mod+-"], linux: ["mod+-"] },
    enabled: () => canEditFile("Editor.Fold"),
    async run() {
      runFileEditorAction("Editor.Fold");
    },
  });
  registerAction({
    id: "Editor.Unfold",
    title: "Unfold Code Block",
    titleKey: "editor.unfold",
    scope: "editor",
    shortcutContext: "file-editor",
    defaultShortcuts: {
      mac: ["mod+=", "mod+plus"],
      win: ["mod+=", "mod+plus"],
      linux: ["mod+=", "mod+plus"],
    },
    enabled: () => canEditFile("Editor.Unfold"),
    async run() {
      runFileEditorAction("Editor.Unfold");
    },
  });
  registerAction({
    id: "Editor.FoldAll",
    title: "Fold All Code Blocks",
    titleKey: "editor.foldAll",
    scope: "editor",
    shortcutContext: "file-editor",
    defaultShortcuts: { mac: ["mod+shift+-"], win: ["mod+shift+-"], linux: ["mod+shift+-"] },
    enabled: () => canEditFile("Editor.FoldAll"),
    async run() {
      runFileEditorAction("Editor.FoldAll");
    },
  });
  registerAction({
    id: "Editor.UnfoldAll",
    title: "Unfold All Code Blocks",
    titleKey: "editor.unfoldAll",
    scope: "editor",
    shortcutContext: "file-editor",
    defaultShortcuts: {
      mac: ["mod+shift+plus"],
      win: ["mod+shift+plus"],
      linux: ["mod+shift+plus"],
    },
    enabled: () => canEditFile("Editor.UnfoldAll"),
    async run() {
      runFileEditorAction("Editor.UnfoldAll");
    },
  });
  registerAction({
    id: "Editor.SelectNextOccurrence",
    title: "Select Word / Next Occurrence",
    titleKey: "editor.selectNextOccurrenceAction",
    scope: "editor",
    shortcutContext: "file-editor",
    defaultShortcuts: { mac: ["mod+d"], win: ["mod+d"], linux: ["mod+d"] },
    enabled: () => canEditFile("Editor.SelectNextOccurrence"),
    async run() {
      runFileEditorAction("Editor.SelectNextOccurrence");
    },
  });
  registerAction({
    id: "Editor.ToggleLineComment",
    title: "Toggle Line Comment",
    titleKey: "editor.toggleLineCommentAction",
    scope: "editor",
    shortcutContext: "file-editor",
    defaultShortcuts: { mac: ["mod+/"], win: ["mod+/"], linux: ["mod+/"] },
    enabled: () => canEditFile("Editor.ToggleLineComment"),
    async run() {
      runFileEditorAction("Editor.ToggleLineComment");
    },
  });
  registerAction({
    id: "Editor.MoveLineUp",
    title: "Move Line Up",
    titleKey: "editor.moveLineUpAction",
    scope: "editor",
    shortcutContext: "file-editor",
    defaultShortcuts: { mac: ["alt+arrowup"], win: ["alt+arrowup"], linux: ["alt+arrowup"] },
    enabled: () => canEditFile("Editor.MoveLineUp"),
    async run() {
      runFileEditorAction("Editor.MoveLineUp");
    },
  });
  registerAction({
    id: "Editor.MoveLineDown",
    title: "Move Line Down",
    titleKey: "editor.moveLineDownAction",
    scope: "editor",
    shortcutContext: "file-editor",
    defaultShortcuts: { mac: ["alt+arrowdown"], win: ["alt+arrowdown"], linux: ["alt+arrowdown"] },
    enabled: () => canEditFile("Editor.MoveLineDown"),
    async run() {
      runFileEditorAction("Editor.MoveLineDown");
    },
  });
  registerAction({
    id: "Editor.CopyLineUp",
    title: "Copy Line Up",
    titleKey: "editor.copyLineUpAction",
    scope: "editor",
    shortcutContext: "file-editor",
    defaultShortcuts: {
      mac: ["shift+alt+arrowup"],
      win: ["shift+alt+arrowup"],
      linux: ["shift+alt+arrowup"],
    },
    enabled: () => canEditFile("Editor.CopyLineUp"),
    async run() {
      runFileEditorAction("Editor.CopyLineUp");
    },
  });
  registerAction({
    id: "Editor.CopyLineDown",
    title: "Copy Line Down",
    titleKey: "editor.copyLineDownAction",
    scope: "editor",
    shortcutContext: "file-editor",
    defaultShortcuts: {
      mac: ["shift+alt+arrowdown"],
      win: ["shift+alt+arrowdown"],
      linux: ["shift+alt+arrowdown"],
    },
    enabled: () => canEditFile("Editor.CopyLineDown"),
    async run() {
      runFileEditorAction("Editor.CopyLineDown");
    },
  });
  registerAction({
    id: "Editor.DeleteLine",
    title: "Delete Line",
    titleKey: "editor.deleteLineAction",
    scope: "editor",
    shortcutContext: "file-editor",
    defaultShortcuts: { mac: ["mod+shift+k"], win: ["mod+shift+k"], linux: ["mod+shift+k"] },
    enabled: () => canEditFile("Editor.DeleteLine"),
    async run() {
      runFileEditorAction("Editor.DeleteLine");
    },
  });
}
