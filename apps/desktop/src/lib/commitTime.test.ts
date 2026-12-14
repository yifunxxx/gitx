import { afterEach, expect, it, vi } from "vitest";
import { formatCommitTime } from "./commitTime";

afterEach(() => vi.restoreAllMocks());

it("reuses formatted timestamps during repeated row renders and bounds retained results", () => {
  const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  const start = 1_700_000_000;
  const expected = formatter.format(new Date(start * 1000));
  // The JS API exposes format as a getter returning a bound function.
  const prototype: { readonly format: unknown } = Intl.DateTimeFormat.prototype;
  const calls = vi.spyOn(prototype, "format", "get");
  expect(formatCommitTime(start)).toBe(expected);
  expect(formatCommitTime(start)).toBe(expected);
  expect(formatCommitTime(start, "compact")).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d$/);
  expect(calls).toHaveBeenCalledTimes(1);
  for (let i = 1; i <= 512; i++) formatCommitTime(start + i * 60);
  calls.mockClear();
  expect(formatCommitTime(start)).toBe(expected);
  expect(calls).toHaveBeenCalledOnce();
});

it("keeps the existing fallback for invalid timestamps", () => {
  expect(formatCommitTime(Number.NaN)).toBe("NaN");
  expect(formatCommitTime(Number.POSITIVE_INFINITY)).toBe("Infinity");
  expect(formatCommitTime(Number.NaN, "compact")).toBe("NaN");
});
