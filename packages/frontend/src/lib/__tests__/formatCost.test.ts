import { describe, expect, it } from "vitest";
import { formatCostUsd } from "../formatCost.js";

describe("formatCostUsd", () => {
  it.each([
    [0, "$0.00"],
    [0.0001, "<$0.01"],
    [0.0099, "<$0.01"],
    [0.01, "$0.01"],
    [0.126, "$0.13"],
    [12, "$12.00"],
  ])("formats %s as %s", (cost, expected) => {
    expect(formatCostUsd(cost)).toBe(expected);
  });
});
