import type { LogFilters, RefEntry } from "@/lib/backend";

export const presets = [
  ["last24h", "24.hours"], ["last7d", "7.days"], ["last30d", "30.days"], ["lastYear", "365.days"],
] as const;

export function splitValues(value: string) {
  return [...new Set(value.split(/[,\n]/).map((part) => part.trim()).filter(Boolean))];
}

/** OpenIDEA-style speed search: substring first, then word and path boundaries. */
export function wordMatchIndices(text: string, query: string): number[] | null {
  if (!query) return [];
  const lower = text.toLocaleLowerCase();
  const needle = query.toLocaleLowerCase();
  const at = lower.indexOf(needle);
  if (at >= 0) return Array.from({ length: needle.length }, (_, index) => at + index);
  const matches: number[] = [];
  let next = 0;
  for (let index = 0; index < lower.length && next < needle.length; index++) {
    const previous = index > 0 ? text[index - 1]! : " ";
    const current = text[index]!;
    const boundary = index === 0 || /[\s_./:-]/.test(previous) ||
      (current !== current.toLocaleLowerCase() && previous === previous.toLocaleLowerCase());
    if (lower[index] === needle[next] && (next === 0 ? boundary : matches.at(-1) === index - 1 || boundary)) {
      matches.push(index);
      next++;
    }
  }
  return next === needle.length ? matches : null;
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Convert the picker syntax to explicit revision arguments, never Git flags. */
export function branchArguments(values: string[], refs: RefEntry[]): string[] {
  const exact = new Map<string, string>();
  for (const ref of refs) {
    exact.set(ref.fullName, ref.fullName);
    if (!exact.has(ref.name)) exact.set(ref.name, ref.fullName);
  }
  const include = new Set<string>();
  const exclude = new Set<string>();
  let positive = false;
  function expand(value: string) {
    if (exact.has(value)) return [exact.get(value)!];
    if (value.startsWith("/") && value.endsWith("/") && value.length > 2) {
      const match = new RegExp(value.slice(1, -1), "i");
      return refs.filter((ref) => match.test(ref.name)).map((ref) => ref.fullName);
    }
    if (value.includes("..")) {
      const range = /^(.*?)\s*(\.\.\.?)(.*?)$/.exec(value);
      return range ? [`${exact.get(range[1]!) ?? range[1]}${range[2]}${exact.get(range[3]!) ?? range[3]}`] : [value];
    }
    if (/[*?]/.test(value)) {
      const glob = new RegExp(`^${value.split(/([*?])/).map((part) => part === "*" ? ".*" : part === "?" ? "." : escapeRegex(part)).join("")}$`);
      return refs.filter((ref) => glob.test(ref.name) || glob.test(ref.fullName)).map((ref) => ref.fullName);
    }
    return [value];
  }
  for (const value of values) {
    const negative = value.startsWith("-") || value.startsWith("^");
    const term = negative ? value.slice(1).trim() : value;
    if (!term || term.startsWith("-")) throw new Error("invalid revision");
    positive ||= !negative;
    for (const rev of expand(term)) (negative ? exclude : include).add(rev);
  }
  if (!values.length) return [];
  if (!positive) for (const ref of refs) include.add(ref.fullName);
  // An unmatched positive pattern must not turn into the unfiltered --all query.
  if (!include.size) return ["HEAD", "^HEAD"];
  return [...include, ...[...exclude].map((value) => `^${value}`)];
}

export function authorToken(value: string): string {
  return /<[^<>]+>$/.exec(value)?.[0] ?? value;
}

export function dateBound(day: string, upper: boolean) {
  if (!day) return null;
  const date = new Date(`${day}T${upper ? "23:59:59" : "00:00:00"}`);
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

export function dateInput(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return "";
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

export function rememberQuery(recent: LogFilters[], filters: LogFilters, limit = 10) {
  if (!(filters.text || filters.authors?.length || filters.revisions?.length || filters.paths?.length || filters.since || filters.until)) return recent;
  const snapshot = JSON.parse(JSON.stringify(filters)) as LogFilters;
  const key = JSON.stringify(snapshot);
  return [snapshot, ...recent.filter((entry) => JSON.stringify(entry) !== key)].slice(0, limit);
}
