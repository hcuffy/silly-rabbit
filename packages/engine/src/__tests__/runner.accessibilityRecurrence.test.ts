import type { Finding } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { runEngineLoop } from "../runner.js";
import type { CapturedObservation } from "../types.js";

const URL = "https://dev.rabbit.example/locations";

function observation(elements: string[], overrides: Partial<CapturedObservation> = {}): CapturedObservation {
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
    ...overrides,
  };
}

interface SightOptions {
  existingFindings?: Finding[];
  runId?: string;
  renderPending?: boolean;
}

async function sight(elements: string[], options: SightOptions = {}): Promise<Finding> {
  const { existingFindings = [], runId = "run-1", renderPending } = options;
  const output = await runEngineLoop({
    runId,
    charter: "a11y",
    mode: "smoke",
    observations: [observation(elements, { renderPending })],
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

    const repeated = await sight(elements, { existingFindings: [baselined], runId: "run-2" });

    expect(repeated).toMatchObject({ id: baselined.id, status: "RECURRING", verdict: "KNOWN" });
  });

  it.each([
    ["a number", "button[id=ember12]", "button[id=ember98]"],
    ["a UUID", "button[id=3f2a9c1e-7b4d-4e8a-9f10-ab12cd34ef56]", "button[id=c9d8e7f6-1a2b-4c3d-8e9f-0a1b2c3d4e5f]"],
    ["an ObjectId", "a[href=/items/507f1f77bcf86cd799439011]", "a[href=/items/65a1c0ffee9d3b2a1f4e8c7d]"],
  ])("ignores %s that changes inside an element between runs", async (_label, before, after) => {
    const baselined = await sight([before]);

    const repeated = await sight([after], { existingFindings: [baselined], runId: "run-2" });

    expect(repeated.status).toBe("RECURRING");
  });

  it.each([
    ["the count rises", ["button", "button"]],
    ["a different element starts violating", ["a[href=/help]"]],
  ])("reports the violation as new when %s", async (_label, elements) => {
    const baselined = await sight(["button"]);

    const grown = await sight(elements, { existingFindings: [baselined], runId: "run-2" });
    const afterwards = await sight(elements, { existingFindings: [grown], runId: "run-3" });

    expect(grown).toMatchObject({ id: baselined.id, status: "NEW", verdict: "REGRESSION" });
    expect(grown.audit?.summary).toMatch(new RegExp(`^${elements.length} button`));
    expect(grown.audit?.summary).toContain(elements[0]);
    expect(afterwards).toMatchObject({ status: "RECURRING", verdict: "REGRESSION" });
  });

  it("compares counts for a finding stored before elements were recorded", async () => {
    const baselined = await sight(["button"]);
    const audit = { ...baselined.audit!, elements: undefined };

    const unchanged = await sight(["button"], { existingFindings: [{ ...baselined, audit }], runId: "run-2" });
    const grown = await sight(["button", "button"], { existingFindings: [{ ...baselined, audit }], runId: "run-2" });

    expect(unchanged.status).toBe("RECURRING");
    expect(grown).toMatchObject({ status: "NEW", verdict: "REGRESSION" });
  });

  it("keeps the baseline when a run renders only part of the page", async () => {
    const baselined = await sight(["button", "a"]);

    const partial = await sight(["button"], { existingFindings: [baselined], runId: "run-2", renderPending: true });
    const complete = await sight(["button", "a"], { existingFindings: [partial], runId: "run-3" });

    expect(partial.audit).toEqual(baselined.audit);
    expect(complete).toMatchObject({ status: "RECURRING", verdict: "KNOWN" });
  });

  it("adds violations found on a partial render without forgetting known ones", async () => {
    const baselined = await sight(["button", "a"]);

    const partial = await sight(["input"], { existingFindings: [baselined], runId: "run-2", renderPending: true });
    const complete = await sight(["button", "a", "input"], { existingFindings: [partial], runId: "run-3" });

    expect(partial).toMatchObject({ status: "NEW", verdict: "REGRESSION" });
    expect(complete).toMatchObject({ status: "RECURRING", verdict: "REGRESSION" });
  });

  it("leaves an unchanged dismissed violation dismissed", async () => {
    const baselined = await sight(["button"]);

    const repeated = await sight(["button"], { existingFindings: [{ ...baselined, status: "DISMISSED" }], runId: "run-2" });

    expect(repeated.status).toBe("DISMISSED");
  });

  it.each([
    ["the count rises", ["button", "button"]],
    ["a different element starts violating", ["a[href=/help]"]],
  ])("does not let a dismissal hide a distinct violation when %s", async (_label, elements) => {
    const baselined = await sight(["button"]);
    const dismissed: Finding = { ...baselined, status: "DISMISSED", humanVerdict: "intended_behavior" };

    const grown = await sight(elements, { existingFindings: [dismissed], runId: "run-2" });

    expect(grown).toMatchObject({ status: "NEW", verdict: "REGRESSION" });
    expect(grown.humanVerdict).toBeUndefined();
  });

  it("catches a swap between two elements that share a tag", async () => {
    const baselined = await sight(["span @aaaaaaaa.11111111", "span @bbbbbbbb.22222222"]);

    const swapped = await sight(["span @aaaaaaaa.11111111", "span @cccccccc.33333333"], { existingFindings: [baselined], runId: "run-2" });

    expect(swapped).toMatchObject({ status: "NEW", verdict: "REGRESSION" });
  });

  it("keeps a human confirmation on a finding that was not dismissed", async () => {
    const baselined = await sight(["button"]);

    const grown = await sight(["button", "button"], {
      existingFindings: [{ ...baselined, humanVerdict: "confirmed_issue" }],
      runId: "run-2",
    });

    expect(grown).toMatchObject({ status: "NEW", humanVerdict: "confirmed_issue" });
  });

  it("matches elements stored before identities were recorded", async () => {
    const baselined = await sight(["span", "span"]);

    const repeated = await sight(["span @aaaaaaaa.11111111", "span @bbbbbbbb.22222222"], { existingFindings: [baselined], runId: "run-2" });

    expect(repeated.status).toBe("RECURRING");
  });
});
