import type { Baseline, Finding } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { acceptIntoBaseline } from "../baselineStates.js";
import type { AnthropicLike } from "../judge.js";
import { buildAcceptedBaseline, runEngineLoop } from "../runner.js";
import type { EngineLoopInput, EngineLoopOutput } from "../types.js";

const URL = "https://dev.rabbit.example/locations";
const LIST = '- heading "Locations" [level=1]\n- button "Edit"';
const DIALOG = `${LIST}\n- dialog "Edit location":\n  - button "Save"`;
const BROKEN_DIALOG = `${DIALOG}\n  - link "Help"`;
const WIZARD = '- heading "Review order" [level=1]\n- textbox "Note"\n- checkbox "Terms"\n- button "Confirm"';
const CHANGED_WIZARD = `${WIZARD}\n- link "Back"`;

function judgeClient(): AnthropicLike {
  return {
    messages: {
      create: () =>
        Promise.resolve({
          content: [
            { type: "tool_use", name: "submit_verdict", input: { verdict: "REGRESSION", severity: "HIGH", reasoning: "changed", confidence: 0.9 } },
          ],
          usage: { input_tokens: 100, output_tokens: 50 },
        }),
    },
  };
}

interface RunOptions {
  previous?: EngineLoopOutput;
  url?: string;
}

function run(runId: string, snapshots: string[], { previous, url = URL }: RunOptions = {}): Promise<EngineLoopOutput> {
  const input: EngineLoopInput = {
    runId,
    charter: "test the locations flow",
    observations: snapshots.map((ariaSnapshot) => ({ url, ariaSnapshot })),
    existingBaselines: previous?.baselines ?? [],
    existingFindings: previous?.findings ?? [],
    judge: { clientFactory: judgeClient },
  };
  return runEngineLoop(input);
}

function accept(existing: Baseline, finding: Finding): Baseline {
  const accepted = buildAcceptedBaseline(finding, existing.capturedAt)!;
  return acceptIntoBaseline({ existing, accepted, replacedEvidence: finding.evidence });
}

describe("runEngineLoop screen identity", () => {
  it("learns a dialog and another view at the same URL on a first run without divergence", async () => {
    const first = await run("run-1", [LIST, DIALOG, WIZARD]);

    expect(first.findings).toHaveLength(0);
    expect(first.llmCallsUsed).toBe(0);
    expect(first.baselines).toHaveLength(2);
  });

  it("keeps each screen at one URL approved across runs", async () => {
    const first = await run("run-1", [LIST, DIALOG, WIZARD]);
    const second = await run("run-2", [WIZARD, DIALOG, LIST], { previous: first });

    expect(second.findings).toHaveLength(0);
    expect(second.baselines).toHaveLength(0);
  });

  it("still reports a regression inside a dialog against the dialog baseline", async () => {
    const first = await run("run-1", [LIST, DIALOG]);
    const second = await run("run-2", [LIST, BROKEN_DIALOG], { previous: first });

    expect(second.findings).toHaveLength(1);
    expect(second.findings[0]?.evidence.structureSnapshotBefore).toBe(
      first.baselines.find((baseline) => baseline.ariaSnapshotMasked.includes("dialog"))?.ariaSnapshotMasked,
    );
  });

  it("diffs a changed view against the most similar learned state", async () => {
    const first = await run("run-1", [LIST, WIZARD]);
    const second = await run("run-2", [CHANGED_WIZARD], { previous: first });

    expect(second.findings).toHaveLength(1);
    expect(second.findings[0]?.evidence.structureSnapshotBefore).toBe(first.baselines[0]?.alternateStates?.[0]?.ariaSnapshotMasked);
  });

  it("keeps the other views approved when one changed view is accepted", async () => {
    const first = await run("run-1", [LIST, WIZARD]);
    const changed = await run("run-2", [CHANGED_WIZARD], { previous: first });
    const accepted = accept(first.baselines[0]!, changed.findings[0]!);

    const third = await run("run-3", [LIST, CHANGED_WIZARD], { previous: { ...first, baselines: [accepted] } });

    expect(third.findings).toHaveLength(0);
  });

  it("leaves the baseline unchanged when the same finding is accepted twice", async () => {
    const first = await run("run-1", [LIST, WIZARD]);
    const changed = await run("run-2", [CHANGED_WIZARD], { previous: first });
    const once = accept(first.baselines[0]!, changed.findings[0]!);
    const twice = accept(once, changed.findings[0]!);

    const third = await run("run-3", [LIST, CHANGED_WIZARD], { previous: { ...first, baselines: [twice] } });

    expect(twice).toEqual(once);
    expect(third.findings).toHaveLength(0);
  });

  it("keeps every view when two findings diffed against the same alternate are accepted", async () => {
    const otherChange = `${WIZARD}\n- link "Help"\n- link "Terms"`;
    const first = await run("run-1", [LIST, WIZARD]);
    const changed = await run("run-2", [CHANGED_WIZARD, otherChange], { previous: first });
    const accepted = changed.findings.reduce(accept, first.baselines[0]!);

    const third = await run("run-3", [LIST, CHANGED_WIZARD, otherChange], { previous: { ...first, baselines: [accepted] } });

    expect(changed.findings).toHaveLength(2);
    expect(third.findings).toHaveLength(0);
  });

  it("flags a changed title of a known named dialog in a later run", async () => {
    const titled = (title: string) => `${LIST}\n- dialog "${title}":\n  - heading "${title}" [level=2]`;
    const first = await run("run-1", [LIST, titled("Order confirmed")]);
    const second = await run("run-2", [LIST, titled("Payment failed")], { previous: first });

    expect(second.baselines).toHaveLength(0);
    expect(second.findings).toHaveLength(1);
    expect(second.findings[0]).toMatchObject({ type: "STATE_DIVERGENCE", status: "NEW" });
    expect(second.findings[0]?.evidence.ariaSnapshotBefore).toContain("Order confirmed");
  });

  it("stores different dialogs of the learning run as approved states of one screen", async () => {
    const remove = `${LIST}\n- dialog "Delete location":\n  - button "Delete"`;
    const first = await run("run-1", [LIST, DIALOG, remove]);
    const second = await run("run-2", [remove, DIALOG, LIST], { previous: first });

    expect(first.baselines).toHaveLength(2);
    expect(first.baselines[1]?.alternateStates).toHaveLength(1);
    expect(second.findings).toHaveLength(0);
  });

  it("flags a renamed selected tab in a later run", async () => {
    const tabs = (name: string) => `- tablist:\n  - tab "General"\n  - tab "${name}" [selected]`;
    const first = await run("run-1", [tabs("Billing")]);
    const second = await run("run-2", [tabs("Payment failed")], { previous: first });

    expect(second.baselines).toHaveLength(0);
    expect(second.findings).toHaveLength(1);
  });

  it("drops the old text when an accepted structure-only finding replaces the structure", async () => {
    const first = await run("run-1", [LIST]);
    const changed = await run("run-2", [WIZARD], { previous: first });
    const { structureSnapshot, structureSnapshotBefore, fingerprint } = changed.findings[0]!.evidence;
    const evidence = { ariaSnapshot: structureSnapshot, ariaSnapshotBefore: structureSnapshotBefore, fingerprint };
    const accepted = accept(first.baselines[0]!, { ...changed.findings[0]!, evidence });

    const third = await run("run-3", [WIZARD], { previous: { ...first, baselines: [accepted] } });

    expect(accepted.textSnapshot).toBeUndefined();
    expect(third.findings).toHaveLength(0);
  });

  it.each([
    ["tab query parameter", `${URL}?tab=a`, `${URL}?tab=b`],
    ["hash route step", `${URL}#/order?step=1`, `${URL}#/order?step=2`],
  ])("keys separate baselines by %s", async (_label, firstUrl, secondUrl) => {
    const first = await run("run-1", [LIST], { url: firstUrl });
    const second = await run("run-2", [WIZARD], { previous: first, url: secondUrl });

    expect(second.findings).toHaveLength(0);
    expect(second.baselines[0]?.screenId).not.toBe(first.baselines[0]?.screenId);
  });

  it("keys a switched tab separately and leaves the default tab identity unchanged", async () => {
    const tabs = (selected: string) =>
      `- tablist:\n  - tab "General"${selected === "General" ? " [selected]" : ""}\n  - tab "Billing"${selected === "Billing" ? " [selected]" : ""}`;
    const plain = await run("run-1", [LIST]);
    const general = await run("run-1", [tabs("General")]);
    const billing = await run("run-1", [tabs("Billing")]);

    expect(general.baselines[0]?.screenId).toBe(plain.baselines[0]?.screenId);
    expect(billing.baselines[0]?.screenId).not.toBe(plain.baselines[0]?.screenId);
  });
});
