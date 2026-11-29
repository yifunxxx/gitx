/** Abbreviate complete object IDs; named refs and revision expressions stay intact. */
export function revisionLabel(revision: string, length = 7): string {
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(revision) ? revision.slice(0, length) : revision;
}
