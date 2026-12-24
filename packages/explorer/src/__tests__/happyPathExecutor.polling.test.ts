import type { AnthropicLike } from "@silly-rabbit/engine";
import type { ResearchInventory } from "@silly-rabbit/shared";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeHappyPathCheck } from "../happyPathExecutor.js";

const BASE_URL = "http://polling.local";
const POLLING_PAGE = '<html><body><button type="button">Save</button><script>setInterval(() => fetch("/poll"), 100)</script></body></html>';

const RESEARCH: ResearchInventory = {
  featureId: "locations",
  sectionUrl: BASE_URL,
  sectionHeading: "Locations",
  detectedLanguage: "en",
  elements: [{ kind: "button", accessibleName: "Save", role: "button" }],
  entityFields: [],
  ariaSnapshotMasked: "- heading",
  capturedAt: new Date(),
};

const passingJudge: AnthropicLike = {
  messages: {
    create: () =>
      Promise.resolve({
        content: [{ type: "tool_use", name: "submit_check_outcome", input: { passed: true, reasoning: "ok", confidence: 0.9 } }],
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
  },
};

describe("executeHappyPathCheck on a page that polls forever", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  it("completes the check instead of timing out waiting for network idle", async () => {
    const page = await browser.newPage();
    await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: POLLING_PAGE }));
    await page.goto(BASE_URL);

    const result = await executeHappyPathCheck({
      page,
      research: RESEARCH,
      hypothesisId: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
      check: { description: "press Save", action: "click", expectedOutcome: "saved", targetElement: "Save" },
      runId: "run-1",
      judge: { clientFactory: () => passingJudge },
    });

    expect(result.checkOutcome.result).toBe("passed");
  }, 20_000);
});
