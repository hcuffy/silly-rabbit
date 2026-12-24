import { describe, expect, it } from "vitest";
import { formatVideoOffset } from "../formatVideoOffset.js";

describe("formatVideoOffset", () => {
  it.each([
    [0, "0:00"],
    [999, "0:00"],
    [14_000, "0:14"],
    [65_400, "1:05"],
    [600_000, "10:00"],
    [3_725_000, "1:02:05"],
  ])("formats %d ms as %s", (offsetMs, expected) => {
    expect(formatVideoOffset(offsetMs)).toBe(expected);
  });
});
