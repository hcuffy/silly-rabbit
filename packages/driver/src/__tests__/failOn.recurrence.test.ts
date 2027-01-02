import { runEngineLoop, type CapturedObservation, type EngineLoopInput } from "@silly-rabbit/engine";
import { describe, expect, it } from "vitest";
import { shouldFailRun } from "../failOn.js";

const OBSERVATION: CapturedObservation = { url: "https://dev.rabbit.example/orders", ariaSnapshot: '- heading "Order confirmed" [level=1]' };
const CHANGED: CapturedObservation = { ...OBSERVATION, ariaSnapshot: '- heading "Payment failed" [level=1]' };

function judging(verdict: string): EngineLoopInput["judge"] {
  return {
    clientFactory: () => ({
      messages: {
        create: () =>
          Promise.resolve({
            content: [
              { type: "tool_use", id: "call", name: "submit_verdict", input: { verdict, severity: "HIGH", reasoning: "r", confidence: 0.95 } },
            ],
            usage: { input_tokens: 1, output_tokens: 1 },
          }),
      },
    }),
  };
}

async function runTwiceAfterBaseline(verdict: string) {
  const shared = { charter: "orders", judge: judging(verdict) };
  const first = await runEngineLoop({ ...shared, runId: "run-1", observations: [OBSERVATION], existingBaselines: [], existingFindings: [] });
  const second = await runEngineLoop({
    ...shared,
    runId: "run-2",
    observations: [CHANGED],
    existingBaselines: first.baselines,
    existingFindings: [],
  });
  const third = await runEngineLoop({
    ...shared,
    runId: "run-3",
    observations: [CHANGED],
    existingBaselines: first.baselines,
    existingFindings: second.findings,
  });
  return { second: second.findings, third: third.findings };
}

describe("shouldFailRun across runs", () => {
  it.each(["REGRESSION", "NEEDS_HUMAN"])("keeps failing --fail-on new while a %s stays untriaged", async (verdict) => {
    const { second, third } = await runTwiceAfterBaseline(verdict);

    expect(shouldFailRun(second, { failOn: "new" })).toBe(true);
    expect(third).toMatchObject([{ status: "RECURRING", verdict }]);
    expect(shouldFailRun(third, { failOn: "new" })).toBe(true);
  });

  it("passes a recurring regression under new once a human has triaged it", async () => {
    const { third } = await runTwiceAfterBaseline("REGRESSION");

    expect(
      shouldFailRun(
        third.map((finding) => ({ ...finding, humanVerdict: "confirmed_issue" as const })),
        { failOn: "new" },
      ),
    ).toBe(false);
  });

  it("keeps an intended change passing when it recurs", async () => {
    const { third } = await runTwiceAfterBaseline("INTENDED_CHANGE");

    expect(shouldFailRun(third, { failOn: "any" })).toBe(false);
  });
});
