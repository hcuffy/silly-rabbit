import type { Finding } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { runEngineLoop } from "../runner.js";
import type { CapturedObservation, EngineLoopInput } from "../types.js";

const URL = "https://dev.rabbit.example/fleet/locations";
const HEALTHY: CapturedObservation = { url: URL, ariaSnapshot: '- heading "Locations" [level=1]' };
const FAILED: CapturedObservation = {
  url: URL,
  ariaSnapshot: "",
  documentTitle: "",
  isBlank: false,
  loadFailed: true,
  consoleErrors: ["route failed to load: net::ERR_FAILED"],
};

function loopInput(overrides: Partial<EngineLoopInput>): EngineLoopInput {
  return {
    runId: "run-2",
    charter: "test the locations flow",
    observations: [FAILED],
    existingBaselines: [],
    existingFindings: [],
    judge: {
      clientFactory: () => ({
        messages: {
          create: () => {
            throw new Error("judge must not be called");
          },
        },
      }),
    },
    ...overrides,
  };
}

describe("runEngineLoop with a route that failed to load", () => {
  it("does not learn an empty baseline", async () => {
    const output = await runEngineLoop(loopInput({}));

    expect(output.baselines).toEqual([]);
    expect(output.findings.map((finding) => finding.type)).toEqual(["CONSOLE_ERROR"]);
  });

  it("raises no divergence against an existing baseline and never calls the judge", async () => {
    const learned = await runEngineLoop(loopInput({ runId: "run-1", observations: [HEALTHY] }));

    const output = await runEngineLoop(loopInput({ existingBaselines: learned.baselines }));

    expect(output.findings.map((finding) => finding.type)).toEqual(["CONSOLE_ERROR"]);
    expect(output.llmCallsUsed).toBe(0);
  });

  it("leaves open findings on that screen unresolved", async () => {
    const broken = { ...HEALTHY, httpErrors: [{ method: "GET", url: `${URL}/api`, status: 500 }] };
    const first = await runEngineLoop(loopInput({ runId: "run-1", observations: [broken] }));
    const open: Finding[] = first.findings;

    const output = await runEngineLoop(loopInput({ existingBaselines: first.baselines, existingFindings: open }));

    expect(output.findings.some((finding) => finding.status === "RESOLVED")).toBe(false);
  });
});
