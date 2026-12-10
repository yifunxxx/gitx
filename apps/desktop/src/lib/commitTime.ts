const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
// Bound the shared cache independently of repository size and the number of pages visited.
const formattedTimes = new Map<number, string>();
const cacheLimit = 512;

export function formatCommitTime(seconds: number): string {
  const cached = formattedTimes.get(seconds);
  if (cached !== undefined) return cached;
  try {
    const formatted = formatter.format(new Date(seconds * 1000));
    if (formattedTimes.size >= cacheLimit) {
      const oldest = formattedTimes.keys().next();
      if (!oldest.done) formattedTimes.delete(oldest.value);
    }
    formattedTimes.set(seconds, formatted);
    return formatted;
  } catch {
    return String(seconds);
  }
}
