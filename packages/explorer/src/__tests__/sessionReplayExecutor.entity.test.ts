import { acceptIntoBaseline, buildAcceptedBaseline, type AnthropicLike } from "@silly-rabbit/engine";
import type { Baseline, SessionRecordingStep } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeSessionReplayStep, type SessionReplayStepResult } from "../sessionReplayExecutor.js";

const STEP: SessionRecordingStep = { action: "click", selectorStrategy: "role", role: "button", accessibleName: "Refresh", timestampOffsetMs: 0 };

const judge: AnthropicLike = {
  messages: {
    create: () =>
      Promise.resolve({
        content: [
          { type: "tool_use", name: "submit_verdict", input: { verdict: "REGRESSION", severity: "HIGH", reasoning: "data", confidence: 0.9 } },
        ],
        usage: { input_tokens: 100, output_tokens: 50 },
      }),
  },
};

describe("executeSessionReplayStep — entities sharing a screen id, real chromium", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
    await page.route("https://shop.invalid/**", (route) => {
      const shown = new URL(route.request().url()).searchParams.get("show");
      return route.fulfill({ contentType: "text/html", body: `<h1>Order ${shown}</h1><button>Refresh</button>` });
    });
  });

  afterAll(async () => {
    await browser.close();
  });

  async function replay(path: string, baseline?: Baseline, runId = "run-2"): Promise<SessionReplayStepResult> {
    await page.goto(`https://shop.invalid/o/${path}`);
    return executeSessionReplayStep({
      page,
      step: STEP,
      runId,
      charter: "session-replay: order",
      judge: { clientFactory: () => judge },
      getBaseline: (screenId) => Promise.resolve(baseline?.screenId === screenId ? baseline : undefined),
      getExistingFinding: () => Promise.resolve(undefined),
    });
  }

  async function learnBoth(): Promise<Baseline> {
    const first = (await replay("1?show=1", undefined, "run-1")).newBaseline!;
    return (await replay("2?show=2", first, "run-1")).newBaseline!;
  }

  it("flags one order showing another order's text", async () => {
    const { findings } = await replay("2?show=1", await learnBoth());

    expect(findings.map((finding) => finding.type)).toEqual(["STATE_DIVERGENCE"]);
  });

  it("stays quiet when an accepted change is replayed again", async () => {
    const learned = await learnBoth();
    const [finding] = (await replay("2?show=1", learned)).findings;
    const accepted = buildAcceptedBaseline(finding!, new Date())!;
    const baseline = acceptIntoBaseline({ existing: learned, accepted, replacedEvidence: finding!.evidence });

    expect((await replay("2?show=1", baseline, "run-3")).findings).toEqual([]);
  });
});
