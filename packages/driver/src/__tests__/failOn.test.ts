import type { Finding } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { shouldFailRun } from "../failOn.js";

interface FailCase {
  label: string;
  overrides: Partial<Finding>;
  failsOnAny: boolean;
  failsOnNew: boolean;
}

function makeFinding(overrides: Partial<Finding>): Finding {
  return {
    id: "finding",
    runId: "run",
    screenId: "/start",
    type: "STATE_DIVERGENCE",
    evidence: {},
    dedupKey: "finding",
    status: "NEW",
    createdAt: new Date("2026-03-04T10:00:00.000Z"),
    updatedAt: new Date("2026-03-04T10:00:00.000Z"),
    ...overrides,
  };
}

describe("shouldFailRun", () => {
  it.each<FailCase>([
    { label: "a new regression", overrides: { verdict: "REGRESSION" }, failsOnAny: true, failsOnNew: true },
    { label: "a finding that needs a human", overrides: { verdict: "NEEDS_HUMAN" }, failsOnAny: true, failsOnNew: true },
    { label: "a change judged intended on this run", overrides: { verdict: "INTENDED_CHANGE" }, failsOnAny: false, failsOnNew: false },
    { label: "a change judged intended that recurred", overrides: { status: "RECURRING", verdict: "KNOWN" }, failsOnAny: true, failsOnNew: false },
    { label: "a dismissed finding", overrides: { status: "DISMISSED", verdict: "REGRESSION" }, failsOnAny: false, failsOnNew: false },
    { label: "a resolved finding", overrides: { status: "RESOLVED", verdict: "REGRESSION" }, failsOnAny: false, failsOnNew: false },
    {
      label: "a resolved finding that reappeared",
      overrides: { status: "NEW", verdict: "REGRESSION", runIds: ["earlier", "run"] },
      failsOnAny: true,
      failsOnNew: true,
    },
    {
      label: "a finding a human marked intended",
      overrides: { verdict: "REGRESSION", humanVerdict: "intended_behavior" },
      failsOnAny: false,
      failsOnNew: false,
    },
    {
      label: "an issue a human confirmed over the judge",
      overrides: { verdict: "INTENDED_CHANGE", humanVerdict: "confirmed_issue" },
      failsOnAny: true,
      failsOnNew: true,
    },
  ])("handles $label", ({ overrides, failsOnAny, failsOnNew }) => {
    const findings = [makeFinding(overrides)];

    expect(shouldFailRun(findings, "any")).toBe(failsOnAny);
    expect(shouldFailRun(findings, "new")).toBe(failsOnNew);
    expect(shouldFailRun(findings, "never")).toBe(false);
  });
});
