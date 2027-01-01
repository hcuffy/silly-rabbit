import { describe, expect, it } from "vitest";
import { AgentActionSchema, AgentTurnSchema, MAX_ACTIONS_PER_TURN } from "../agentAction.js";
import { RunSchema } from "../run.js";

const CLICK_ACTION = { kind: "click", target: { by: "role", role: "button", value: "Save" } };

describe("AgentTurnSchema", () => {
  it("accepts a batch of one to five actions", () => {
    expect(AgentTurnSchema.safeParse({ reasoning: "go", actions: [CLICK_ACTION] }).success).toBe(true);
    const fullBatch = Array.from({ length: MAX_ACTIONS_PER_TURN }, () => CLICK_ACTION);
    expect(AgentTurnSchema.safeParse({ reasoning: "go", actions: fullBatch }).success).toBe(true);
  });

  it("rejects an empty batch and a batch above the cap", () => {
    expect(AgentTurnSchema.safeParse({ reasoning: "go", actions: [] }).success).toBe(false);
    const oversizedBatch = Array.from({ length: MAX_ACTIONS_PER_TURN + 1 }, () => CLICK_ACTION);
    expect(AgentTurnSchema.safeParse({ reasoning: "go", actions: oversizedBatch }).success).toBe(false);
  });

  it("accepts a goal report but no pass condition from the turn", () => {
    expect(AgentTurnSchema.safeParse({ reasoning: "done", goalReached: true }).success).toBe(true);
    expect(AgentTurnSchema.safeParse({ reasoning: "done", goalReached: true, expectedEndState: { urlContains: "/done" } }).success).toBe(false);
  });

  it("rejects unknown keys so a model cannot smuggle extra fields", () => {
    expect(AgentTurnSchema.safeParse({ reasoning: "go", actions: [CLICK_ACTION], selector: "#x" }).success).toBe(false);
    expect(AgentActionSchema.safeParse({ kind: "click", target: { by: "css", value: "#x" } }).success).toBe(false);
    expect(AgentActionSchema.safeParse({ kind: "click", target: { by: "role", value: "Save", testId: "x" } }).success).toBe(false);
  });

  it("only allows same-origin relative navigation paths", () => {
    expect(AgentActionSchema.safeParse({ kind: "navigate", path: "/locations" }).success).toBe(true);
    expect(AgentActionSchema.safeParse({ kind: "navigate", path: "//evil.example" }).success).toBe(false);
    expect(AgentActionSchema.safeParse({ kind: "navigate", path: "https://evil.example" }).success).toBe(false);
  });

  it("bounds wait durations", () => {
    expect(AgentActionSchema.safeParse({ kind: "wait", milliseconds: 60_000 }).success).toBe(false);
  });
});

describe("RunSchema agent and routing fields", () => {
  const BASE_RUN = {
    id: "7c1d8b0e-5f43-4f0a-9a52-0d2f2f3c1a11",
    charter: "log in",
    mode: "agent",
    targetBaseUrl: "http://mock.local",
    status: "COMPLETED",
    startedAt: new Date("2026-01-01T00:00:00.000Z"),
    stepsUsed: 1,
    llmCallsUsed: 2,
    costUsd: 0.01,
  };

  it("persists routing, llmUsage and the agent summary", () => {
    const run = RunSchema.parse({
      ...BASE_RUN,
      routing: "auto",
      llmUsage: {
        routing: "auto",
        entries: [{ providerId: "anthropic", model: "claude-haiku-4-5", calls: 2, inputTokens: 10, outputTokens: 5, costUsd: 0.01 }],
        totalInputTokens: 10,
        totalOutputTokens: 5,
      },
      agent: { turnsUsed: 2, actionsExecuted: 3, stopReason: "goal_reported", goalClaimed: true, endStateVerified: true, verificationNotes: [] },
    });
    expect(run.llmUsage?.entries[0]?.providerId).toBe("anthropic");
    expect(run.agent?.stopReason).toBe("goal_reported");
  });

  it("keeps legacy runs without the new fields valid", () => {
    expect(RunSchema.parse({ ...BASE_RUN, mode: "charter" }).llmUsage).toBeUndefined();
  });
});
