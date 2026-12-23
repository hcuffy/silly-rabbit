import { describe, expect, it } from "vitest";
import { parseRun } from "../parseRun.js";

describe("parseRun", () => {
  it("revives dates nested in authOutcome (including storageStateCapturedAt) and steps", () => {
    const run = parseRun({
      id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
      charter: "smoke check: x",
      mode: "smoke",
      targetBaseUrl: "https://dev.example",
      status: "COMPLETED",
      startedAt: "2026-01-01T00:00:00.000Z",
      finishedAt: "2026-01-01T00:01:00.000Z",
      stepsUsed: 1,
      llmCallsUsed: 0,
      costUsd: 0,
      authOutcome: {
        loginStatus: "authenticated",
        method: "storage_state",
        checkedAt: "2026-01-01T00:00:05.000Z",
        storageStateCapturedAt: "2025-12-31T10:00:00.000Z",
      },
      steps: [{ index: 0, url: "https://dev.example/", observedAt: "2026-01-01T00:00:06.000Z", consoleErrorCount: 0, httpErrorCount: 0 }],
    });

    expect(run.authOutcome?.checkedAt).toEqual(new Date("2026-01-01T00:00:05.000Z"));
    expect(run.authOutcome?.storageStateCapturedAt).toEqual(new Date("2025-12-31T10:00:00.000Z"));
    expect(run.steps?.[0]?.observedAt).toEqual(new Date("2026-01-01T00:00:06.000Z"));
    expect(run.finishedAt).toEqual(new Date("2026-01-01T00:01:00.000Z"));
  });

  it("parses a run with no authOutcome or steps", () => {
    const run = parseRun({
      id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
      charter: "c",
      targetBaseUrl: "https://dev.example",
      status: "PENDING",
      startedAt: "2026-01-01T00:00:00.000Z",
      stepsUsed: 0,
      llmCallsUsed: 0,
      costUsd: 0,
    });

    expect(run.authOutcome).toBeUndefined();
    expect(run.steps).toBeUndefined();
  });
});

describe("parseRun — llmUsage, routing and agent summary", () => {
  it("round-trips the routing metadata a run carries", () => {
    const run = parseRun({
      id: "7c1d8b0e-5f43-4f0a-9a52-0d2f2f3c1a11",
      charter: "x",
      mode: "agent",
      targetBaseUrl: "http://mock.local",
      status: "COMPLETED",
      startedAt: "2026-01-01T00:00:00.000Z",
      stepsUsed: 1,
      llmCallsUsed: 1,
      costUsd: 0.001,
      routing: "openai",
      llmUsage: {
        routing: "openai",
        entries: [{ providerId: "openai", model: "gpt-5-mini", calls: 1, inputTokens: 5, outputTokens: 2, costUsd: 0.001 }],
        totalInputTokens: 5,
        totalOutputTokens: 2,
      },
      agent: { turnsUsed: 1, actionsExecuted: 1, stopReason: "turn_cap", goalClaimed: false, endStateVerified: false, verificationNotes: [] },
    });
    expect(run.routing).toBe("openai");
    expect(run.llmUsage?.entries[0]?.model).toBe("gpt-5-mini");
    expect(run.agent?.stopReason).toBe("turn_cap");
  });
});
