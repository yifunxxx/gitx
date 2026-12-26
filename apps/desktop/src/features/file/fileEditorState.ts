import { Compartment, EditorState, type StateEffect } from "@codemirror/state";
import { history } from "@codemirror/commands";
import {
  parseSource,
  sourceExtensions,
  type SourceSnapshot,
} from "@/components/common/preservedText";
import { editorSearchState } from "@/features/editor/editorSearch";
import { editorFoldingState } from "@/features/editor/editorFolding";

// Component callbacks and view-specific extensions are removed before caching.
// Only document state survives; hidden tabs do not retain EditorViews or DOM.
export const fileViewConfig = new Compartment();
export type FileEditorSnapshot = {
  state: EditorState;
  scroll: StateEffect<unknown>;
  source: SourceSnapshot;
  generation: number;
  editable: boolean;
  // Retain only display intent. Re-read Git and the disk after a tab switch.
  blame?: {
    path: string;
    navigation: number;
    diskRevision?: number;
    ignoreWhitespace: boolean;
  };
};

export function createFileEditorState(text: string) {
  const source = parseSource(text);
  return EditorState.create({
    doc: source.doc,
    extensions: [
      sourceExtensions(source),
      history(),
      editorSearchState,
      editorFoldingState,
      // Selection is document state and must survive removing view callbacks.
      EditorState.allowMultipleSelections.of(true),
      fileViewConfig.of([]),
    ],
  });
}
