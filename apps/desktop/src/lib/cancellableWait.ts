type WaitResult<T> = { cancelled: false; value: T } | { cancelled: true };

/** Stop retaining a caller while an external operation cannot be cancelled. */
export function cancellableWait<T>(operation: Promise<T>) {
  let cancel!: () => void;
  const cancelled = new Promise<WaitResult<T>>((resolve) => {
    cancel = () => resolve({ cancelled: true });
  });
  // Keep handlers outside the caller's scope. A pending browser operation may
  // retain them until it settles, but must not retain the caller's editor/DOM.
  const settled = operation.then<WaitResult<T>>((value) => ({ cancelled: false, value }));
  return { result: Promise.race([settled, cancelled]), cancel };
}
