const LIMIT = 50;

function key(repositoryPath: string) {
  return `gitx.commitMessageHistory.${repositoryPath}`;
}

function parseHistory(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value)
      ? value
          .filter((message): message is string => typeof message === "string" && !!message.trim())
          .slice(0, LIMIT)
      : [];
  } catch {
    return [];
  }
}

export function loadCommitMessageHistory(
  repositoryPath: string | null,
  storage?: Pick<Storage, "getItem">,
): string[] {
  if (!repositoryPath) return [];
  try {
    return parseHistory((storage ?? localStorage).getItem(key(repositoryPath)));
  } catch {
    return [];
  }
}

export function recordCommitMessage(
  repositoryPath: string,
  history: readonly string[],
  message: string,
  storage?: Pick<Storage, "setItem"> & Partial<Pick<Storage, "getItem">>,
): string[] {
  const text = message.trim();
  if (!text) return [...history];
  const next = new Set([text, ...history]);
  try {
    // Reconcile after a failed read. If storage is still unreadable, leave it intact.
    const target = storage ?? localStorage;
    const historyKey = key(repositoryPath);
    for (const saved of parseHistory(target.getItem?.(historyKey) ?? null)) next.add(saved);
    target.setItem(historyKey, JSON.stringify([...next].slice(0, LIMIT)));
  } catch {
    // A storage failure should not turn a successful Git commit into an error.
  }
  return [...next].slice(0, LIMIT);
}
