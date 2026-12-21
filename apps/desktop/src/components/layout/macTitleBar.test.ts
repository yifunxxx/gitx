import { expect, it } from "vitest";
import { macTitleBarHeight } from "./macTitleBar";

it("uses GitHub Desktop title-bar heights for each macOS generation", () => {
  expect(macTitleBarHeight("26.6.2")).toBe(32);
  expect(macTitleBarHeight("15.1")).toBe(26);
  expect(macTitleBarHeight("11.0")).toBe(26);
  expect(macTitleBarHeight("10.15.7")).toBe(22);
  expect(macTitleBarHeight("")).toBe(32);
});
