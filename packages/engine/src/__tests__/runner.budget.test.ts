import { describe, expect, it } from "vitest";
import type { AnthropicLike, AnthropicMessageResponse } from "../judge.js";
import { runEngineLoop } from "../runner.js";
import type { CapturedObservation, EngineLoopInput } from "../types.js";

const URL = "https://dev.rabbit.example/fleet/auth/platform/locations";

function observation(overrides: Partial<CapturedObservation> = {}): CapturedObservation {
  return { url: URL, ariaSnapshot: '- heading "Locations" [level=1]', ...overrides };
}

function loopInput(overrides: Partial<EngineLoopInput> = {}): EngineLoopInput {
  return {
    runId: "run-1",
    charter: "test the locations flow",
    observations: [],
    existingBaselines: [],
    existingFindings: [],
    judge: {
      clientFactory: () => ({
        messages: {
          create: () => {
            throw new Error("judge should not be called in this test");
          },
        },
      }),
    },
    ...overrides,
  };
}

describe("runEngineLoop — budget caps enforced on the real client boundary", () => {
  it("run 2: the cap also stops an Opus escalation that would start past maxLlmCalls, inside a single judgement", async () => {
    const run1 = await runEngineLoop(loopInput({ runId: "run-1", observations: [observation({ ariaSnapshot: '- heading "Locations" [level=1]' })] }));
    let clientCalls = 0;
    const lowConfidenceClient: AnthropicLike = {
      messages: {
        create: () => {
          clientCalls += 1;
          return Promise.resolve<AnthropicMessageResponse>({
            content: [
              {
                type: "tool_use",
                name: "submit_verdict",
                input: { verdict: "INTENDED_CHANGE", severity: "LOW", reasoning: "unsure", confidence: 0.1 },
              },
            ],
            usage: { input_tokens: 100, output_tokens: 50 },
          });
        },
      },
    };

    const run2 = await runEngineLoop(
      loopInput({
        runId: "run-2",
        maxLlmCalls: 1,
        judge: { clientFactory: () => lowConfidenceClient },
        observations: [observation({ ariaSnapshot: '- heading "Locations" [level=1]\n- text "changed"' })],
        existingBaselines: run1.baselines,
        existingFindings: run1.findings,
      }),
    );

    const divergence = run2.findings.find((f) => f.type === "STATE_DIVERGENCE");
    expect(clientCalls).toBe(1);
    expect(run2.llmCallsUsed).toBe(1);
    expect(divergence?.verdict).toBe("NEEDS_HUMAN");
    expect(divergence?.escalatedToOpus).toBe(false);
  });

  it("run 2: maxUsdPerRun stops the next judgement once spend reaches the cap", async () => {
    const urlA = "https://dev.rabbit.example/fleet/auth/platform/locations";
    const urlB = "https://dev.rabbit.example/fleet/auth/platform/vehicles";
    const run1 = await runEngineLoop(
      loopInput({
        runId: "run-1",
        observations: [
          observation({ url: urlA, ariaSnapshot: '- heading "Locations" [level=1]' }),
          observation({ url: urlB, ariaSnapshot: '- heading "Vehicles" [level=1]' }),
        ],
      }),
    );
    let clientCalls = 0;
    const expensiveClient: AnthropicLike = {
      messages: {
        create: () => {
          clientCalls += 1;
          return Promise.resolve<AnthropicMessageResponse>({
            content: [
              { type: "tool_use", name: "submit_verdict", input: { verdict: "REGRESSION", severity: "HIGH", reasoning: "r", confidence: 0.9 } },
            ],
            usage: { input_tokens: 1_000_000, output_tokens: 0 },
          });
        },
      },
    };

    const run2 = await runEngineLoop(
      loopInput({
        runId: "run-2",
        maxUsdPerRun: 1,
        judge: { clientFactory: () => expensiveClient },
        observations: [
          observation({ url: urlA, ariaSnapshot: '- heading "Locations" [level=1]\n- text "changed-a"' }),
          observation({ url: urlB, ariaSnapshot: '- heading "Vehicles" [level=1]\n- text "changed-b"' }),
        ],
        existingBaselines: run1.baselines,
        existingFindings: run1.findings,
      }),
    );

    expect(clientCalls).toBe(1);
    expect(run2.costUsd).toBeCloseTo(3, 10);
    expect(run2.findings.filter((f) => f.type === "STATE_DIVERGENCE" && f.verdict === "NEEDS_HUMAN")).toHaveLength(1);
  });
});
