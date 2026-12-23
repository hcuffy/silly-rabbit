import { describe, expect, it } from "vitest";
import type { AnthropicLike, AnthropicMessageResponse } from "../judge.js";
import { runEngineLoop } from "../runner.js";
import type { CapturedObservation, EngineLoopInput } from "../types.js";

const SCREEN_URL = "https://dev.rabbit.example/fleet/auth/platform/locations";

function observation(overrides: Partial<CapturedObservation> = {}): CapturedObservation {
  return { url: SCREEN_URL, ariaSnapshot: '- heading "Locations" [level=1]', ...overrides };
}

function countingRegressionClient(): { client: AnthropicLike; callCount: () => number } {
  let calls = 0;
  const response: AnthropicMessageResponse = {
    content: [
      {
        type: "tool_use",
        name: "submit_verdict",
        input: { verdict: "REGRESSION", severity: "HIGH", reasoning: "changed", confidence: 0.9 },
      },
    ],
    usage: { input_tokens: 100, output_tokens: 50 },
  };
  return {
    client: {
      messages: {
        create: () => {
          calls += 1;
          return Promise.resolve(response);
        },
      },
    },
    callCount: () => calls,
  };
}

function loopInput(overrides: Partial<EngineLoopInput>, client: AnthropicLike): EngineLoopInput {
  return {
    runId: "run-1",
    charter: "smoke check: example",
    observations: [],
    existingBaselines: [],
    existingFindings: [],
    judge: { clientFactory: () => client },
    ...overrides,
  };
}

async function learnBaselineThenChange(): Promise<{ baselines: EngineLoopInput["existingBaselines"]; changed: CapturedObservation }> {
  const { client } = countingRegressionClient();
  const learned = await runEngineLoop(loopInput({ observations: [observation()] }, client));
  return { baselines: learned.baselines, changed: observation({ ariaSnapshot: '- heading "Locations" [level=1]\n- button "Delete everything"' }) };
}

describe("runEngineLoop — mode is honored, not assumed", () => {
  it("charter mode (explicit and default) judges a diverged screen against its baseline", async () => {
    const { baselines, changed } = await learnBaselineThenChange();

    for (const mode of ["charter", undefined] as const) {
      const { client, callCount } = countingRegressionClient();
      const output = await runEngineLoop(loopInput({ mode, runId: "run-2", observations: [changed], existingBaselines: baselines }, client));

      expect(output.findings.filter((finding) => finding.type === "STATE_DIVERGENCE")).toHaveLength(1);
      expect(callCount()).toBe(1);
    }
  });

  it("smoke mode never judges, never compares and never learns baselines for the same input", async () => {
    const { baselines, changed } = await learnBaselineThenChange();
    const { client, callCount } = countingRegressionClient();

    const output = await runEngineLoop(
      loopInput(
        { mode: "smoke", runId: "run-2", observations: [changed, observation({ url: `${SCREEN_URL}/7` })], existingBaselines: baselines },
        client,
      ),
    );

    expect(callCount()).toBe(0);
    expect(output.llmCallsUsed).toBe(0);
    expect(output.baselines).toEqual([]);
    expect(output.findings).toEqual([]);
  });

  it("smoke mode still reports deterministic oracle findings", async () => {
    const { client, callCount } = countingRegressionClient();

    const output = await runEngineLoop(
      loopInput(
        {
          mode: "smoke",
          observations: [
            observation({
              consoleErrors: ["TypeError: x is undefined at app.js:1:1"],
              httpErrors: [{ method: "GET", url: "https://dev.rabbit.example/api/locations", status: 500 }],
              isBlank: true,
            }),
          ],
        },
        client,
      ),
    );

    expect(output.findings.map((finding) => finding.type).sort()).toEqual(["BLANK_SCREEN", "CONSOLE_ERROR", "HTTP_ERROR"]);
    expect(callCount()).toBe(0);
  });

  it("smoke mode does not resolve an open charter-mode divergence it never looked for, but resolves a vanished deterministic finding", async () => {
    const { baselines, changed } = await learnBaselineThenChange();
    const { client } = countingRegressionClient();
    const charterRun = await runEngineLoop(
      loopInput(
        { runId: "run-2", observations: [{ ...changed, consoleErrors: ["TypeError: gone soon at app.js:1:1"] }], existingBaselines: baselines },
        client,
      ),
    );
    const openFindings = charterRun.findings.map((finding) => ({ ...finding, status: "NEW" as const }));
    expect(openFindings.map((finding) => finding.type).sort()).toEqual(["CONSOLE_ERROR", "STATE_DIVERGENCE"]);

    const smokeRun = await runEngineLoop(
      loopInput(
        { mode: "smoke", runId: "run-3", observations: [observation()], existingBaselines: baselines, existingFindings: openFindings },
        client,
      ),
    );

    const resolved = smokeRun.findings.filter((finding) => finding.status === "RESOLVED");
    expect(resolved.map((finding) => finding.type)).toEqual(["CONSOLE_ERROR"]);
  });
});
