import { describe, expect, it } from "vitest";
import { describeSmokeCharter, lowerBudgetCap, RouteScopeSchema, RunBudgetSchema } from "../../runScope.js";
import { RunSchema } from "../run.js";
import { DEFAULT_RUN_MODE, RunModeSchema } from "../runMode.js";

const LEGACY_RUN_DOCUMENT = {
  id: "7c1d8b0e-5f43-4f0a-9a52-0d2f2f3c1a11",
  charter: "test the locations flow",
  targetBaseUrl: "http://mock.local",
  status: "COMPLETED",
  startedAt: new Date("2026-01-01T00:00:00.000Z"),
  stepsUsed: 1,
  llmCallsUsed: 0,
  costUsd: 0,
};

describe("RunSchema.mode", () => {
  it("defaults a legacy run document that has no mode field to charter", () => {
    expect(RunSchema.parse(LEGACY_RUN_DOCUMENT).mode).toBe("charter");
    expect(DEFAULT_RUN_MODE).toBe("charter");
  });

  it("keeps an explicit smoke mode", () => {
    expect(RunSchema.parse({ ...LEGACY_RUN_DOCUMENT, mode: "smoke" }).mode).toBe("smoke");
  });

  it("rejects an unknown mode instead of silently defaulting it", () => {
    expect(RunSchema.safeParse({ ...LEGACY_RUN_DOCUMENT, mode: "explore" }).success).toBe(false);
    expect(RunModeSchema.safeParse("Smoke").success).toBe(false);
  });
});

describe("RouteScopeSchema", () => {
  it("accepts concrete include paths and wildcard exclude patterns", () => {
    expect(RouteScopeSchema.safeParse({ include: ["/locations", "/reports/weekly"], exclude: ["/admin/**", "/logout"] }).success).toBe(true);
  });

  it.each([
    ["wildcard in include", { include: ["/locations/*"] }],
    ["include without leading slash", { include: ["locations"] }],
    ["protocol-relative include", { include: ["//evil.example/x"] }],
    ["query string in exclude", { exclude: ["/search?q=1"] }],
    ["whitespace in exclude", { exclude: ["/a b"] }],
    ["unknown key", { allow: ["/x"] }],
  ])("rejects %s", (_label, scope) => {
    expect(RouteScopeSchema.safeParse(scope).success).toBe(false);
  });
});

describe("RunBudgetSchema and lowerBudgetCap", () => {
  it("rejects non-positive and non-integer caps", () => {
    expect(RunBudgetSchema.safeParse({ maxLlmCalls: 0 }).success).toBe(false);
    expect(RunBudgetSchema.safeParse({ maxLlmCalls: 1.5 }).success).toBe(false);
    expect(RunBudgetSchema.safeParse({ maxUsdPerRun: -1 }).success).toBe(false);
  });

  it("can only lower an operator cap, never raise it", () => {
    expect(lowerBudgetCap(50, 10)).toBe(10);
    expect(lowerBudgetCap(50, 500)).toBe(50);
    expect(lowerBudgetCap(50, undefined)).toBe(50);
    expect(lowerBudgetCap(undefined, 10)).toBe(10);
    expect(lowerBudgetCap(undefined, undefined)).toBeUndefined();
  });

  it("describes a smoke charter from its subject", () => {
    expect(describeSmokeCharter("staging")).toBe("smoke check: staging");
  });
});
