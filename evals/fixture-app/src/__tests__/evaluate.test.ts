import { describe, expect, it } from "vitest";
import { compareJourney, evaluateFixtureShop } from "../evaluate.js";
import { formatTable } from "../report.js";

describe("fixture shop evaluation", () => {
  it("produces the expected result for every mutation, identically each time", async () => {
    const first = await evaluateFixtureShop();
    const second = await evaluateFixtureShop();

    expect(first.scenarios).toEqual([
      { mutation: "none", journey: "completed", changedScreens: [], asExpected: true },
      { mutation: "reordered-data", journey: "completed", changedScreens: ["products"], asExpected: true },
      { mutation: "renamed-button", journey: "stopped", stoppedAt: "add to cart", changedScreens: [], asExpected: true },
      { mutation: "moved-button", journey: "completed", changedScreens: ["checkout"], asExpected: true },
      { mutation: "removed-target", journey: "stopped", stoppedAt: "place order", changedScreens: ["checkout"], asExpected: true },
    ]);
    expect(first.passed).toBe(true);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(formatTable(first)).toContain("renamed-button  stopped    add to cart");
  });

  it("flags a result that differs from the expectation", () => {
    const baseline = { fingerprints: { checkout: "a" } };

    const scenario = compareJourney("removed-target", baseline, { fingerprints: { checkout: "a" } });

    expect(scenario).toMatchObject({ journey: "completed", changedScreens: [], asExpected: false });
    expect(formatTable({ schemaVersion: 1, passed: false, scenarios: [scenario] })).toMatch(/NO\n\nFAILED$/);
  });
});
