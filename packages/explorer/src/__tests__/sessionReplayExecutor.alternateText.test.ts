import type { AnthropicLike } from "@silly-rabbit/engine";
import type { Baseline, SessionRecordingStep } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { executeSessionReplayStep, type SessionReplayStepResult } from "../sessionReplayExecutor.js";

const STEP: SessionRecordingStep = { action: "click", selectorStrategy: "role", role: "button", accessibleName: "Refresh", timestampOffsetMs: 0 };

const judge: AnthropicLike = {
  messages: {
    create: () =>
      Promise.resolve({
        content: [
          { type: "tool_use", name: "submit_verdict", input: { verdict: "REGRESSION", severity: "HIGH", reasoning: "copy", confidence: 0.9 } },
        ],
        usage: { input_tokens: 100, output_tokens: 50 },
      }),
  },
};

describe("executeSessionReplayStep — visible text on alternate states, real chromium", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
  });

  afterAll(async () => {
    await browser.close();
  });

  async function replay(body: string, baseline?: Baseline): Promise<SessionReplayStepResult> {
    await page.setContent(`<html><body>${body}<button aria-label="Refresh">Refresh</button></body></html>`);
    return executeSessionReplayStep({
      page,
      step: STEP,
      runId: "run-2",
      charter: "session-replay: order",
      judge: { clientFactory: () => judge },
      getBaseline: (screenId) => Promise.resolve(baseline?.screenId === screenId ? baseline : undefined),
      getPageBaselines: (pageId) => Promise.resolve(baseline?.pageId === pageId ? [baseline] : []),
      getExistingFinding: () => Promise.resolve(undefined),
    });
  }

  it("flags changed copy on an alternate approved state", async () => {
    const primary = (await replay("<h1>Order</h1>")).newBaseline!;
    const { fingerprint, ariaSnapshotMasked, textSnapshot } = (await replay("<p>Order confirmed</p>")).newBaseline!;
    const baseline: Baseline = { ...primary, runId: "run-1", alternateStates: [{ fingerprint, ariaSnapshotMasked, textSnapshot }] };

    const { findings } = await replay("<p>Payment failed</p>", baseline);

    expect(findings).toHaveLength(1);
    expect(findings[0]?.evidence.ariaSnapshotBefore).toBe(textSnapshot);
    expect(findings[0]?.evidence.ariaSnapshot).toContain("Payment failed");
  });

  it("learns a new state of a screen learned in this run without retrying it", async () => {
    const primary = (await replay("<h1>Order</h1>")).newBaseline!;
    const wait = vi.spyOn(page, "waitForTimeout");

    const result = await replay("<p>Order confirmed</p>", primary);

    expect(wait).not.toHaveBeenCalled();
    expect(result.newBaseline?.alternateStates).toHaveLength(1);
    wait.mockRestore();
  });

  it("flags a changed title of a known named dialog", async () => {
    const dialog = (title: string): string => `<div role="dialog" aria-labelledby="title"><h2 id="title">${title}</h2></div>`;
    const learned = (await replay(dialog("Order confirmed"))).newBaseline!;

    const result = await replay(dialog("Payment failed"), { ...learned, runId: "run-1" });

    expect(result.newBaseline).toBeUndefined();
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.evidence.ariaSnapshotBefore).toContain("Order confirmed");
  });
});
