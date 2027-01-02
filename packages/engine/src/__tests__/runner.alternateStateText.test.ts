import { BaselineSchema, type Baseline, type Finding } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { acceptIntoBaseline } from "../baselineStates.js";
import { buildAcceptedBaseline, runEngineLoop } from "../runner.js";
import type { EngineLoopOutput } from "../types.js";

const LIST = '- heading "Orders" [level=1]\n- button "Refresh"';
const orderDialog = (title: string): string => `${LIST}\n- paragraph: ${title}\n- button "Continue"`;
const CONFIRMED = orderDialog("Order confirmed");
const SHIPPED = orderDialog("Order shipped");
const FAILED = orderDialog("Payment failed");

interface RunOptions {
  existingBaselines?: Baseline[];
  runId?: string;
}

function run(snapshots: string[], { existingBaselines = [], runId = randomUUID() }: RunOptions = {}): Promise<EngineLoopOutput> {
  return runEngineLoop({
    runId,
    charter: "check the order page",
    observations: snapshots.map((ariaSnapshot) => ({ url: "https://shop.invalid/order", ariaSnapshot })),
    existingBaselines,
    existingFindings: [],
    maxLlmCalls: 0,
    judge: {
      clientFactory: () => {
        throw new Error("judge should not be called in this test");
      },
    },
  });
}

async function learn(snapshots: string[]): Promise<Baseline> {
  return (await run(snapshots, { runId: "run-1" })).baselines[0]!;
}

function accept(existing: Baseline, finding: Finding): Baseline {
  const accepted = buildAcceptedBaseline(finding, existing.capturedAt)!;
  return acceptIntoBaseline({ existing, accepted, replacedEvidence: finding.evidence });
}

function withoutText(baseline: Baseline): Baseline {
  const alternateStates = (baseline.alternateStates ?? []).map(({ fingerprint, ariaSnapshotMasked }) => ({ fingerprint, ariaSnapshotMasked }));
  return { ...baseline, textSnapshot: undefined, alternateStates };
}

describe("runEngineLoop — visible text on alternate states", () => {
  it("stores each alternate state's own text and keeps it through the stored schema", async () => {
    const baseline = BaselineSchema.parse(await learn([LIST, CONFIRMED]));

    expect(baseline.textSnapshot).toContain("Orders");
    expect(baseline.textSnapshot).not.toContain("Order confirmed");
    expect(baseline.alternateStates?.[0]?.textSnapshot).toContain("Order confirmed");
  });

  it("flags changed copy on an alternate state against that state", async () => {
    const baseline = await learn([LIST, CONFIRMED]);
    const { findings } = await run([LIST, FAILED], { existingBaselines: [baseline] });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.evidence.ariaSnapshotBefore).toBe(baseline.alternateStates?.[0]?.textSnapshot);
    expect(findings[0]?.evidence.ariaSnapshot).toContain("Payment failed");
  });

  it("approves views that share a structure but differ in text within one run", async () => {
    const baseline = await learn([CONFIRMED, SHIPPED]);
    const { findings } = await run([SHIPPED, CONFIRMED], { existingBaselines: [baseline] });

    expect(baseline.alternateStates).toHaveLength(1);
    expect(findings).toEqual([]);
  });

  it("compares against the most similar of the views that share a structure", async () => {
    const baseline = await learn([orderDialog("Parcel left the depot"), orderDialog("Order confirmed today by the store")]);
    const { findings } = await run([orderDialog("Order declined by the store")], { existingBaselines: [baseline] });

    expect(findings[0]?.evidence.ariaSnapshotBefore).toBe(baseline.alternateStates?.[0]?.textSnapshot);
  });

  it.each([
    { name: "primary", learned: [CONFIRMED, LIST], changed: [FAILED, LIST] },
    { name: "alternate", learned: [LIST, CONFIRMED], changed: [LIST, FAILED] },
    { name: "same-structure alternate", learned: [SHIPPED, CONFIRMED], changed: [SHIPPED, orderDialog("Payment confirmed")] },
  ])("accepts changed copy on the $name state only", async ({ learned, changed }) => {
    const baseline = await learn(learned);
    const { findings } = await run(changed, { existingBaselines: [baseline] });
    const accepted = findings.reduce(accept, baseline);

    expect(accepted.alternateStates).toHaveLength(1);
    expect((await run(changed, { existingBaselines: [accepted] })).findings).toEqual([]);
    expect((await run(learned, { existingBaselines: [accepted] })).findings).toHaveLength(1);
  });

  it("adds text to stored alternate states without reporting, then compares it", async () => {
    const legacy = withoutText(await learn([LIST, CONFIRMED]));
    const upgrade = await run([LIST, CONFIRMED], { existingBaselines: [legacy] });

    expect(upgrade.findings).toEqual([]);
    expect(upgrade.baselines[0]?.alternateStates?.[0]?.textSnapshot).toContain("Order confirmed");
    expect((await run([LIST, FAILED], { existingBaselines: upgrade.baselines })).findings).toHaveLength(1);
  });
});
