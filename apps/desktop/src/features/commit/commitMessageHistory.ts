const LIMIT = 50;

function key(repositoryPath: string) {
  return `gitx.commitMessageHistory.${repositoryPath}`;
}

export function loadCommitMessageHistory(
  repositoryPath: string | null,
  storage: Pick<Storage, "getItem"> = localStorage,
): string[] {
  if (!repositoryPath) return [];
  try {
    const value: unknown = JSON.parse(storage.getItem(key(repositoryPath)) ?? "[]");
    return Array.isArray(value)
      ? value
          .filter((message): message is string => typeof message === "string" && !!message.trim())
          .slice(0, LIMIT)
      : [];
  } catch {
    return [];
  }
}

export function recordCommitMessage(
  repositoryPath: string,
  history: readonly string[],
  message: string,
  storage: Pick<Storage, "setItem"> = localStorage,
): string[] {
  const text = message.trim();
  if (!text) return [...history];
  const next = [text, ...history.filter((item) => item !== text)].slice(0, LIMIT);
  try {
    storage.setItem(key(repositoryPath), JSON.stringify(next));
  } catch {
    // A storage failure should not turn a successful Git commit into an error.
  }
  return next;
}
