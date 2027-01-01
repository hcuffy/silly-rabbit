import { describe, expect, it } from "vitest";
import { acceptIntoBaseline } from "../baselineStates.js";
import type { AnthropicLike } from "../judge.js";
import { runEngineLoop } from "../runner.js";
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
    expect(second.findings[0]?.evidence.ariaSnapshotBefore).toBe(
      first.baselines.find((baseline) => baseline.ariaSnapshotMasked.includes("dialog"))?.ariaSnapshotMasked,
    );
  });

  it("diffs a changed view against the most similar learned state", async () => {
    const first = await run("run-1", [LIST, WIZARD]);
    const second = await run("run-2", [CHANGED_WIZARD], { previous: first });

    expect(second.findings).toHaveLength(1);
    expect(second.findings[0]?.evidence.ariaSnapshotBefore).toBe(first.baselines[0]?.alternateStates?.[0]?.ariaSnapshotMasked);
  });

  it("keeps the other views approved when one changed view is accepted", async () => {
    const first = await run("run-1", [LIST, WIZARD]);
    const [baseline] = first.baselines;
    const changed = await run("run-2", [CHANGED_WIZARD], { previous: first });
    const { ariaSnapshot, ariaSnapshotBefore, fingerprint } = changed.findings[0]!.evidence;
    const accepted = acceptIntoBaseline({
      existing: baseline,
      accepted: { ...baseline!, alternateStates: undefined, ariaSnapshotMasked: ariaSnapshot!, fingerprint: fingerprint!, runId: "run-2" },
      replacedAriaSnapshot: ariaSnapshotBefore,
    });

    const third = await run("run-3", [LIST, CHANGED_WIZARD], { previous: { ...first, baselines: [accepted] } });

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
