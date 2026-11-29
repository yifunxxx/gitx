import { expect, it, vi } from "vitest";
import { cancellableWait } from "./cancellableWait";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

it("returns the external result without cancellation", async () => {
  expect(await cancellableWait(Promise.resolve("clipboard text")).result).toEqual({
    cancelled: false,
    value: "clipboard text",
  });
});

it("preserves an external failure for the current caller", async () => {
  const reason = new Error("permission denied");
  await expect(cancellableWait(Promise.reject(reason)).result).rejects.toBe(reason);
});

it.each(["resolve", "reject"] as const)(
  "releases the caller before an external %s arrives and consumes its late completion",
  async (completion) => {
    const source = deferred<string>();
    const externalDone = vi.fn();
    void source.promise.then(externalDone, externalDone);
    const wait = cancellableWait(source.promise);
    wait.cancel();
    wait.cancel();
    expect(await wait.result).toEqual({ cancelled: true });
    expect(externalDone).not.toHaveBeenCalled();
    if (completion === "resolve") source.resolve("late text");
    else source.reject(new Error("late rejection"));
    await source.promise.catch(() => {});
    expect(externalDone).toHaveBeenCalledOnce();
    expect(await wait.result).toEqual({ cancelled: true });
  },
);

it("does not replace an already delivered value when cancelled later", async () => {
  const wait = cancellableWait(Promise.resolve(undefined));
  expect(await wait.result).toEqual({ cancelled: false, value: undefined });
  wait.cancel();
  expect(await wait.result).toEqual({ cancelled: false, value: undefined });
});
