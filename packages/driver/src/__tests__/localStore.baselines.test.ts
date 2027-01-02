import type { Baseline } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { applyEngineOutput } from "../localStore.js";

const baseline: Baseline = { screenId: "screen", fingerprint: "a", ariaSnapshotMasked: "- main", capturedAt: new Date(), runId: "run-1" };

describe("applyEngineOutput baselines", () => {
  it("replaces a stored baseline when the run returns an updated one", () => {
    const updated: Baseline = { ...baseline, alternateStates: [{ fingerprint: "b", ariaSnapshotMasked: "- dialog" }] };

    const store = applyEngineOutput(
      { baselines: [baseline], findings: [] },
      { baselines: [updated], flakyScreenIds: [], findings: [], llmCallsUsed: 0, costUsd: 0 },
    );

    expect(store.baselines).toEqual([updated]);
  });
});
