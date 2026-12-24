import type { AnthropicLike } from "@silly-rabbit/engine";
import type { ResearchInventory } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeHappyPathCheck } from "../happyPathExecutor.js";

const PAGE = `<html><body>
  <input aria-label="Password" type="password" placeholder="Enter it" value="placeholderpw1">
  <input type="password" value="unlabelled-pw2">
  <p>Signed in with unlabelled-pw2</p>
  <dl><dt>API key</dt><dd>termkey3</dd><dt>Password</dt><dd><code>nestedpw4</code></dd></dl>
  <table>
    <tr><td>API key</td><td>rowkey5</td></tr>
    <tr><td>Verification code</td><td>482913</td></tr>
    <tr><th>Password</th><td>headerpw6</td></tr>
  </table>
  <div role="alert">Payment failed</div>
  <button type="button">Save</button>
</body></html>`;

const SECRETS = ["placeholderpw1", "unlabelled-pw2", "termkey3", "nestedpw4", "rowkey5", "482913", "headerpw6"];

const RESEARCH: ResearchInventory = {
  featureId: "settings",
  sectionUrl: "https://dev.rabbit.example/settings",
  sectionHeading: "Settings",
  detectedLanguage: "en",
  elements: [{ kind: "button", accessibleName: "Save", role: "button" }],
  entityFields: [],
  ariaSnapshotMasked: "- heading",
  capturedAt: new Date(),
};

describe("outcome judge secret redaction on real ariaSnapshot output", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
  });

  afterAll(async () => {
    await browser.close();
  });

  it("keeps every secret out of the prompt and out of the stored reasoning", async () => {
    await page.setContent(PAGE);
    const prompts: string[] = [];
    const judge: AnthropicLike = {
      messages: {
        create: (parameters) => {
          prompts.push(JSON.stringify(parameters.messages));
          return Promise.resolve({
            content: [
              {
                type: "tool_use",
                name: "submit_check_outcome",
                input: { passed: false, reasoning: "page shows unlabelled-pw2", confidence: 0.9 },
              },
            ],
            usage: { input_tokens: 1, output_tokens: 1 },
          });
        },
      },
    };

    const result = await executeHappyPathCheck({
      page,
      research: RESEARCH,
      hypothesisId: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
      check: { description: "press Save", action: "click", expectedOutcome: "saved", targetElement: "Save" },
      runId: "run-1",
      judge: { clientFactory: () => judge },
    });

    for (const secret of SECRETS) {
      expect(prompts[0]).not.toContain(secret);
    }
    expect(prompts[0]).toContain("Payment failed");
    expect(result.finding?.reasoning).toBe("page shows [redacted]");
  }, 30_000);
});
