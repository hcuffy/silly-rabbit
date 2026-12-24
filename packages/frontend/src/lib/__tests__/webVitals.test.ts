import { describe, expect, it } from "vitest";
import { rateWebVital } from "../webVitals.js";

describe("rateWebVital", () => {
  it.each([
    ["ttfb", 0, "good"],
    ["ttfb", 800, "good"],
    ["ttfb", 801, "needs-improvement"],
    ["ttfb", 1800, "needs-improvement"],
    ["ttfb", 1801, "poor"],
    ["fcp", 1800, "good"],
    ["fcp", 1801, "needs-improvement"],
    ["fcp", 3000, "needs-improvement"],
    ["fcp", 3001, "poor"],
    ["lcp", 2500, "good"],
    ["lcp", 2501, "needs-improvement"],
    ["lcp", 4000, "needs-improvement"],
    ["lcp", 4001, "poor"],
    ["cls", 0.1, "good"],
    ["cls", 0.11, "needs-improvement"],
    ["cls", 0.25, "needs-improvement"],
    ["cls", 0.251, "poor"],
  ] as const)("rates %s of %s as %s", (metric, value, expected) => {
    expect(rateWebVital(metric, value)).toBe(expected);
  });

  it("returns undefined for an unmeasured metric", () => {
    expect(rateWebVital("lcp", undefined)).toBeUndefined();
  });
});
