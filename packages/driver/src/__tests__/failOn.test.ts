import type { Finding } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { parseFailOnSeverity, shouldFailRun } from "../failOn.js";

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

    expect(shouldFailRun(findings, { failOn: "any" })).toBe(failsOnAny);
    expect(shouldFailRun(findings, { failOn: "new" })).toBe(failsOnNew);
    expect(shouldFailRun(findings, { failOn: "never" })).toBe(false);
  });
});

describe("shouldFailRun severity gate", () => {
  const lowHeader = makeFinding({ type: "SECURITY", severity: "LOW", verdict: "REGRESSION" });
  const undecidedContrast = makeFinding({
    type: "ACCESSIBILITY",
    severity: "LOW",
    audit: { rule: "color-contrast-undecided", summary: "check manually", origin: "http://app.test" },
  });

  it("passes a healthy app whose only findings are low security headers or undecided contrast", () => {
    expect(shouldFailRun([lowHeader, undecidedContrast], { failOn: "any" })).toBe(false);
  });

  it("fails on those findings once low severity is asked for", () => {
    expect(shouldFailRun([lowHeader], { failOn: "any", minimumSeverity: "low" })).toBe(true);
  });

  it("still fails by default on a medium security finding and a low non-security finding", () => {
    expect(shouldFailRun([makeFinding({ type: "SECURITY", severity: "MEDIUM" })], { failOn: "any" })).toBe(true);
    expect(shouldFailRun([makeFinding({ severity: "LOW" })], { failOn: "any" })).toBe(true);
  });

  it.each([
    { severity: "MEDIUM" as const, fails: false },
    { severity: "HIGH" as const, fails: true },
    { severity: "CRITICAL" as const, fails: true },
    { severity: "WARNING" as const, fails: false },
    { severity: undefined, fails: true },
  ])("under a high threshold a $severity finding fails: $fails", ({ severity, fails }) => {
    expect(shouldFailRun([makeFinding({ severity })], { failOn: "any", minimumSeverity: "high" })).toBe(fails);
  });

  it("always fails on an issue a human confirmed", () => {
    const confirmed = makeFinding({ type: "SECURITY", severity: "LOW", humanVerdict: "confirmed_issue" });

    expect(shouldFailRun([confirmed], { failOn: "any", minimumSeverity: "critical" })).toBe(true);
  });

  it("rejects an unknown severity", () => {
    expect(() => parseFailOnSeverity("severe")).toThrow(/invalid --fail-on-severity/);
    expect(parseFailOnSeverity(undefined)).toBeUndefined();
  });
});
