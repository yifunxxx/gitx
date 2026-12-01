import { shallowRef } from "vue";
import { EditorState } from "@codemirror/state";
import {
  parseSource,
  sourceExtensions,
  sourceSnapshot,
  type SourceSnapshot,
} from "@/components/common/preservedText";

type DocumentValue = string | SourceSnapshot;
const textOf = (value: DocumentValue) => (typeof value === "string" ? value : value.text);

// The reactive public strings stay current on demand. Editing compares shared
// immutable trees, so each keystroke need not allocate the complete file.
export class FileDocument {
  private current = shallowRef<DocumentValue>("");
  private saved = shallowRef<DocumentValue>("");

  get text() {
    return textOf(this.current.value);
  }
  set text(value: string) {
    this.current.value = value;
  }
  get baseline() {
    return textOf(this.saved.value);
  }
  set baseline(value: string) {
    this.saved.value = value;
  }

  capture() {
    return this.current.value;
  }

  matches(source: SourceSnapshot): boolean {
    const current = this.current.value;
    // Normal view/cache transitions share the snapshot. External string
    // replacements still need an exact comparison, including line endings.
    return typeof current === "string" ? current === source.text : current.eq(source);
  }
  savedAs(value: DocumentValue) {
    this.saved.value = value;
  }

  update(source: SourceSnapshot) {
    this.current.value = source;
  }

  // Called on mount, where the state was just created from the exact tab text
  // or validated by the snapshot cache. Share the baseline on clean mounts.
  attach(source: SourceSnapshot) {
    const clean = this.current.value === this.saved.value;
    this.update(source);
    if (clean) this.saved.value = this.current.value;
  }

  get dirty(): boolean {
    if (this.current.value === this.saved.value) return false;
    if (typeof this.current.value === "string" && typeof this.saved.value === "string")
      return this.current.value !== this.saved.value;
    // External string replacements are uncommon; normalize once to retain an
    // exact comparison for subsequent edits, including mixed line endings.
    const snapshot = (value: DocumentValue): SourceSnapshot => {
      if (typeof value !== "string") return value;
      const source = parseSource(value);
      return sourceSnapshot(
        EditorState.create({ doc: source.doc, extensions: sourceExtensions(source) }),
      );
    };
    const current = snapshot(this.current.value);
    const saved = snapshot(this.saved.value);
    this.current.value = current;
    this.saved.value = saved;
    return !current.eq(saved);
  }
}
