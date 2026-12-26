import { shallowRef } from "vue";

export const blameColumns = ["revision", "date", "author"] as const;
export const blameColors = ["age", "author", "none"] as const;
type Column = (typeof blameColumns)[number];
type Color = (typeof blameColors)[number];
type Appearance = { columns: readonly Column[]; color: Color };

const key = "gitx.blame.appearance.v1";
const defaults: Appearance = { columns: blameColumns, color: "age" };

function read(): Appearance {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(saved?.columns) && blameColors.includes(saved.color)) {
      const columns = blameColumns.filter((name) => saved.columns.includes(name));
      if (columns.length) return { columns, color: saved.color };
    }
  } catch {
    // Storage may be unavailable in a restricted WebView.
  }
  return defaults;
}

// Only presentation is shared. Annotations and their Git queries stay local to each editor.
export const blameDisplay = shallowRef(read());

function save(value: Appearance) {
  blameDisplay.value = value;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The current window can still use the preference.
  }
}

export function toggleBlameColumn(column: Column) {
  const { columns, color } = blameDisplay.value;
  const next = columns.includes(column)
    ? columns.filter((name) => name !== column)
    : blameColumns.filter((name) => name === column || columns.includes(name));
  if (next.length) save({ columns: next, color });
}

export function setBlameColor(color: Color) {
  save({ ...blameDisplay.value, color });
}

export function resetBlameDisplay() {
  save(defaults);
}
