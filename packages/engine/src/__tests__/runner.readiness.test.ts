import { describe, expect, it } from "vitest";
import { needsConfirmation } from "../baselineReadiness.js";
import { deriveFingerprint } from "../fingerprint.js";
import { runEngineLoop } from "../runner.js";
import type { CapturedObservation, EngineLoopInput } from "../types.js";

const URL = "https://dev.rabbit.example/orders";
const LOADED = '- heading "Orders" [level=1]\n- table';
const LOADING = "- paragraph: Loading…";

function observation(overrides: Partial<CapturedObservation> = {}): CapturedObservation {
  return { url: URL, ariaSnapshot: LOADED, ...overrides };
}

function run(overrides: Partial<EngineLoopInput>): ReturnType<typeof runEngineLoop> {
  return runEngineLoop({
    runId: "run-2",
    charter: "test the orders flow",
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
  });
}

async function learnBaselines(): Promise<EngineLoopInput["existingBaselines"]> {
  return (await run({ runId: "run-1", observations: [observation()] })).baselines;
}

describe("runEngineLoop — readiness against a baseline", () => {
  it("reports a stalled page as unrendered instead of a divergence", async () => {
    const output = await run({
      observations: [observation({ ariaSnapshot: LOADING, renderPending: true })],
      existingBaselines: await learnBaselines(),
    });

    expect(output.findings).toMatchObject([{ type: "OTHER", audit: { rule: "render-stalled" }, status: "NEW" }]);
  });

  it("resolves the stall finding once the page renders and matches", async () => {
    const existingBaselines = await learnBaselines();
    const stalled = await run({ observations: [observation({ ariaSnapshot: LOADING, renderPending: true })], existingBaselines });

    const output = await run({ runId: "run-3", observations: [observation()], existingBaselines, existingFindings: stalled.findings });

    expect(output.findings).toMatchObject([{ type: "OTHER", status: "RESOLVED" }]);
  });

  it("asks for a second capture when only the visible text changed", async () => {
    const [baseline] = await learnBaselines();
    const changed = LOADED.replace("Orders", "Payment failed");

    expect(deriveFingerprint(changed).fingerprint).toBe(baseline?.fingerprint);
    expect(needsConfirmation(observation({ ariaSnapshot: changed }), baseline)).toBe(true);
    expect(needsConfirmation(observation(), baseline)).toBe(false);
  });

  it("lists screens that only passed on retry as flaky, without a finding", async () => {
    const output = await run({ observations: [observation({ flaky: true })], existingBaselines: await learnBaselines() });

    expect(output.flakyScreenIds).toHaveLength(1);
    expect(output.findings).toEqual([]);
  });
});
