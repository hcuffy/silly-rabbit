import { describe, expect, it } from "vitest";
import { RunSchema } from "../run.js";
import { SafetyConfirmBodySchema, SafetyPauseSchema } from "../safetyPause.js";

const BASE_RUN = {
  id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  charter: "x",
  targetBaseUrl: "https://dev.example",
  startedAt: new Date(),
  stepsUsed: 0,
  llmCallsUsed: 0,
  costUsd: 0,
};

describe("SafetyConfirmBodySchema", () => {
  it("accepts only approve or abort and nothing else", () => {
    expect(SafetyConfirmBodySchema.safeParse({ decision: "approve" }).success).toBe(true);
    expect(SafetyConfirmBodySchema.safeParse({ decision: "abort" }).success).toBe(true);
    expect(SafetyConfirmBodySchema.safeParse({ decision: "yes" }).success).toBe(false);
    expect(SafetyConfirmBodySchema.safeParse({ decision: "approve", force: true }).success).toBe(false);
    expect(SafetyConfirmBodySchema.safeParse({}).success).toBe(false);
  });
});

describe("SafetyPauseSchema", () => {
  it("requires at least one check", () => {
    const pause = { providerId: "openai", model: "gpt-6.3-astra", pausedAt: new Date() };
    expect(SafetyPauseSchema.safeParse({ ...pause, checks: [] }).success).toBe(false);
    expect(SafetyPauseSchema.safeParse({ ...pause, checks: [{ id: "a", message: "check" }] }).success).toBe(true);
  });
});

describe("Run schema — safety pause, evidence and allowlist fields", () => {
  it("accepts the awaiting-confirmation status together with a pending pause", () => {
    const parsed = RunSchema.safeParse({
      ...BASE_RUN,
      status: "AWAITING_SAFETY_CONFIRMATION",
      safetyPause: { providerId: "openai", model: "gpt-6.3-astra", checks: [{ message: "m" }], pausedAt: new Date() },
      judgeEvidence: { mode: "stills", fallbackReason: "no_video" },
      allowedActions: { kinds: ["click"] },
    });
    expect(parsed.success).toBe(true);
  });

  it("defaults the new agent-summary counters to zero for runs stored before they existed", () => {
    const parsed = RunSchema.parse({
      ...BASE_RUN,
      status: "COMPLETED",
      agent: { turnsUsed: 1, actionsExecuted: 1, stopReason: "goal_reported", goalClaimed: true, endStateVerified: true, verificationNotes: [] },
    });
    expect(parsed.agent).toMatchObject({ actionsBlockedByScenario: 0, safetyChecksRaised: 0 });
  });

  it("accepts blocked actions on a run step", () => {
    const parsed = RunSchema.safeParse({
      ...BASE_RUN,
      status: "RUNNING",
      steps: [
        {
          index: 0,
          url: "https://dev.example/",
          observedAt: new Date(),
          consoleErrorCount: 0,
          httpErrorCount: 0,
          blockedActions: [{ kind: "click", description: 'click button "Export"', reason: "outside allowlist" }],
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });
});
