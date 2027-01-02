import { launchChromium } from "@silly-rabbit/driver";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeSessionReplayStep } from "../sessionReplayExecutor.js";

const URL = "http://a11y.local/";

describe("executeSessionReplayStep — accessibility (real chromium)", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await launchChromium();
  });

  afterAll(async () => {
    await browser.close();
  });

  it("reports violations on the replayed page", async () => {
    const page = await browser.newPage();
    await page.route(`${URL}**`, (route) =>
      route.fulfill({ contentType: "text/html", body: '<html lang="en"><title>T</title><main><h1>T</h1><button></button></main></html>' }),
    );

    const result = await executeSessionReplayStep({
      page,
      step: { action: "navigate", selectorStrategy: "css", value: URL, timestampOffsetMs: 0 },
      runId: "run-1",
      charter: "a11y",
      accessibilityEnabled: true,
      judge: {
        clientFactory: () => {
          throw new Error("accessibility checks must not call a model");
        },
      },
      getBaseline: () => Promise.resolve(undefined),
      getExistingFinding: () => Promise.resolve(undefined),
    });

    expect(result.findings).toContainEqual(expect.objectContaining({ type: "ACCESSIBILITY", severity: "CRITICAL" }));
    await page.close();
  });
});
