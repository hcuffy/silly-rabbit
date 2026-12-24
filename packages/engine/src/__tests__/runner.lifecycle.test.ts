import type { Finding } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { recurFinding } from "../recurrence.js";
import { runEngineLoop } from "../runner.js";
import type { CapturedObservation, EngineLoopInput } from "../types.js";

const URL = "https://dev.rabbit.example/locations";
const SNAPSHOT = '- heading "Locations" [level=1]';
const ERROR = "TypeError: x is undefined";

function observation(overrides: Partial<CapturedObservation> = {}): CapturedObservation {
  return { url: URL, ariaSnapshot: SNAPSHOT, ...overrides };
}

function run(overrides: Partial<EngineLoopInput>): ReturnType<typeof runEngineLoop> {
  return runEngineLoop({
    runId: "run-2",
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
  });
}

async function seededFinding(overrides: Partial<Finding> = {}): Promise<Finding> {
  const first = await run({ runId: "run-1", observations: [observation({ consoleErrors: [ERROR] })] });
  return { ...first.findings[0]!, ...overrides };
}

describe("runEngineLoop — finding lifecycle", () => {
  it("leaves a dismissed finding unchanged when it recurs, recording only the occurrence", async () => {
    const dismissed = await seededFinding({ status: "DISMISSED" });

    const output = await run({ observations: [observation({ consoleErrors: [ERROR] })], existingFindings: [dismissed] });

    expect(output.findings).toEqual([{ ...dismissed, runIds: ["run-1", "run-2"] }]);
  });

  it("reopens a resolved finding as a new regression when it returns", async () => {
    const resolved = await seededFinding({ status: "RESOLVED", verdict: "KNOWN" });

    const output = await run({ observations: [observation({ consoleErrors: [ERROR] })], existingFindings: [resolved] });

    expect(output.findings[0]).toMatchObject({ id: resolved.id, status: "NEW", verdict: "REGRESSION" });
  });

  it("keeps a reopened finding a regression when the same run sights it again", async () => {
    const resolved = await seededFinding({ status: "RESOLVED" });
    const sighting = { runId: "run-2", seenAt: new Date(), evidence: {} };

    const twice = recurFinding(recurFinding(resolved, sighting), sighting);

    expect(twice).toMatchObject({ status: "NEW", verdict: "REGRESSION" });
  });

  it("keeps the first run on a recurring finding and appends the new run", async () => {
    const open = await seededFinding();

    const output = await run({ observations: [observation({ consoleErrors: [ERROR] })], existingFindings: [open] });

    expect(output.findings[0]).toMatchObject({ runId: "run-1", runIds: ["run-1", "run-2"], status: "RECURRING" });
  });

  it("does not resolve behavior-check or replay findings it never rechecked", async () => {
    const open = await seededFinding();
    const behavior: Finding = { ...open, type: "BEHAVIOR_CHECK_FAILED", origin: "explorer", dedupKey: "behavior" };
    const replayed: Finding = { ...open, origin: "session-replay", dedupKey: "replayed" };

    const output = await run({ observations: [observation()], existingFindings: [behavior, replayed] });

    expect(output.findings).toEqual([]);
  });

  it("does not resolve findings on a screen that came back blank", async () => {
    const open = await seededFinding();

    const output = await run({ observations: [observation({ isBlank: true })], existingFindings: [open] });

    expect(output.findings.filter((finding) => finding.status === "RESOLVED")).toEqual([]);
  });

  it("does not resolve a divergence when no comparison happened", async () => {
    const open = await seededFinding();
    const divergence: Finding = { ...open, type: "STATE_DIVERGENCE", dedupKey: "divergence" };

    const output = await run({ observations: [observation()], existingFindings: [divergence] });

    expect(output.findings).toEqual([]);
  });

  it("does not resolve an audit finding whose screen was not visited, even on a visited origin", async () => {
    const open = await seededFinding();
    const audit: Finding = {
      ...open,
      type: "SECURITY",
      screenId: "unvisited-screen",
      dedupKey: "audit",
      audit: { rule: "missing-header", summary: "missing header", origin: "https://dev.rabbit.example" },
    };

    const output = await run({
      observations: [observation()],
      existingFindings: [audit],
      audit: { securityEnabled: true, performanceEnabled: true },
    });

    expect(output.findings).toEqual([]);
  });
});
