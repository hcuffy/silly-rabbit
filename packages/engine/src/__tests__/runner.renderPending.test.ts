import { describe, expect, it } from "vitest";
import { runEngineLoop } from "../runner.js";
import type { CapturedObservation, EngineLoopInput } from "../types.js";

const URL = "https://dev.rabbit.example/orders";
const PLACEHOLDER = "- paragraph: Loading…";
const ERROR = "TypeError: x is undefined";

function observation(overrides: Partial<CapturedObservation> = {}): CapturedObservation {
  return { url: URL, ariaSnapshot: PLACEHOLDER, ...overrides };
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

describe("runEngineLoop — unfinished renders", () => {
  it.each([
    ["an unfinished render", observation({ renderPending: true })],
    ["an empty page", observation({ ariaSnapshot: "", isBlank: true })],
  ])("does not learn %s as the baseline", async (_label, unfinished) => {
    const output = await run({ observations: [unfinished] });

    expect(output.baselines).toEqual([]);
  });

  it("learns the baseline from a later finished capture of the same screen", async () => {
    const finished = observation({ ariaSnapshot: '- heading "Orders" [level=1]' });

    const output = await run({ observations: [observation({ renderPending: true }), finished] });

    expect(output.baselines).toHaveLength(1);
    expect(output.baselines[0]?.ariaSnapshotMasked).toContain("heading");
  });

  it("still reports the deterministic signals of an unfinished render", async () => {
    const output = await run({ observations: [observation({ renderPending: true, consoleErrors: [ERROR] })] });

    expect(output.findings).toMatchObject([{ type: "CONSOLE_ERROR" }]);
  });

  it("does not resolve a finding from an unfinished render", async () => {
    const first = await run({ runId: "run-1", observations: [observation({ consoleErrors: [ERROR] })] });

    const output = await run({ observations: [observation({ renderPending: true })], existingFindings: first.findings });

    expect(output.findings).toEqual([]);
  });
});
