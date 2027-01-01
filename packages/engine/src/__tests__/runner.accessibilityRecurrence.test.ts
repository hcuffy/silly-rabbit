import type { Finding } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { runEngineLoop } from "../runner.js";
import type { CapturedObservation } from "../types.js";

const URL = "https://dev.rabbit.example/locations";

function observation(elements: string[]): CapturedObservation {
  return {
    url: URL,
    ariaSnapshot: '- heading "Locations" [level=1]',
    auditSignals: [
      {
        category: "ACCESSIBILITY",
        rule: "button-link-name-missing",
        origin: "https://dev.rabbit.example",
        severity: "LOW",
        signature: `button-link-name-missing ${URL}`,
        summary: `${elements.length} button(s) or link(s) without an accessible name: ${elements.slice(0, 3).join(", ")}`,
        elements,
      },
    ],
  };
}

async function sight(elements: string[], existingFindings: Finding[] = [], runId = "run-1"): Promise<Finding> {
  const output = await runEngineLoop({
    runId,
    charter: "a11y",
    mode: "smoke",
    observations: [observation(elements)],
    existingBaselines: [],
    existingFindings,
    audit: { securityEnabled: false, performanceEnabled: false, accessibilityEnabled: true },
    judge: {
      clientFactory: () => ({
        messages: {
          create: () => {
            throw new Error("accessibility checks must not call a model");
          },
        },
      }),
    },
  });
  return output.findings[0]!;
}

describe("runEngineLoop — accessibility recurrence", () => {
  it.each([
    ["the same elements", ["button[id=save]", "button"]],
    ["reordered elements", ["button", "button[id=save]"]],
    ["fewer elements", ["button"]],
  ])("keeps a baselined violation known with %s", async (_label, elements) => {
    const baselined = await sight(["button[id=save]", "button"]);

    const repeated = await sight(elements, [baselined], "run-2");

    expect(repeated).toMatchObject({ id: baselined.id, status: "RECURRING", verdict: "KNOWN" });
  });

  it("ignores numbers that change inside an element between runs", async () => {
    const baselined = await sight(["button[id=ember12]"]);

    const repeated = await sight(["button[id=ember98]"], [baselined], "run-2");

    expect(repeated.status).toBe("RECURRING");
  });

  it.each([
    ["the count rises", ["button", "button"]],
    ["a different element starts violating", ["a[href=/help]"]],
  ])("reports the violation as new when %s", async (_label, elements) => {
    const baselined = await sight(["button"]);

    const grown = await sight(elements, [baselined], "run-2");
    const afterwards = await sight(elements, [grown], "run-3");

    expect(grown).toMatchObject({ id: baselined.id, status: "NEW", verdict: "REGRESSION" });
    expect(grown.audit?.summary).toMatch(new RegExp(`^${elements.length} button`));
    expect(grown.audit?.summary).toContain(elements[0]);
    expect(afterwards).toMatchObject({ status: "RECURRING", verdict: "KNOWN" });
  });

  it("compares counts for a finding stored before elements were recorded", async () => {
    const baselined = await sight(["button"]);
    const audit = { ...baselined.audit!, elements: undefined };

    const unchanged = await sight(["button"], [{ ...baselined, audit }], "run-2");
    const grown = await sight(["button", "button"], [{ ...baselined, audit }], "run-2");

    expect(unchanged.status).toBe("RECURRING");
    expect(grown).toMatchObject({ status: "NEW", verdict: "REGRESSION" });
  });

  it("leaves a dismissed violation dismissed", async () => {
    const baselined = await sight(["button"]);

    const grown = await sight(["button", "button"], [{ ...baselined, status: "DISMISSED" }], "run-2");

    expect(grown.status).toBe("DISMISSED");
  });
});
