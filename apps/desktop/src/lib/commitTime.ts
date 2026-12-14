const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
// Bound the shared cache independently of repository size and the number of pages visited.
const formattedTimes = new Map<number, { local: string; compact: string }>();
const cacheLimit = 512;

function twoDigits(value: number) {
  return String(value).padStart(2, "0");
}

export function formatCommitTime(seconds: number, style: "local" | "compact" = "local"): string {
  const cached = formattedTimes.get(seconds);
  if (cached !== undefined) return cached[style];
  try {
    const date = new Date(seconds * 1000);
    const local = formatter.format(date);
    // Match the tooltip's local day and time, not the UTC date from toISOString().
    const day = `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
    const compact = `${day} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
    const formatted = { local, compact };
    if (formattedTimes.size >= cacheLimit) {
      const oldest = formattedTimes.keys().next();
      if (!oldest.done) formattedTimes.delete(oldest.value);
    }
    formattedTimes.set(seconds, formatted);
    return formatted[style];
  } catch {
    return String(seconds);
  }
}
