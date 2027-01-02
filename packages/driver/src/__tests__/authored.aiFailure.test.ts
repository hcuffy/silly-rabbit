import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { runAssertion } from "../authored/assertions.js";
import { describeStepFailure } from "../authored/stepFailure.js";

describe("authored tests: AI assertion failures", () => {
  it("surfaces the AI reason as the actual result", async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await page.setContent("<p>Payment failed</p>");
    const assertion = { ai: "the order went through" };
    const context = {
      page,
      baseUrl: "http://shop.test",
      timeoutMs: 1000,
      aiVerifier: () => Promise.resolve({ passed: false, reason: "the page reports a failed payment" }),
    };

    const message = await runAssertion(context, { assertion, modifiers: {} }, {}).then(
      () => "",
      (error: Error) => error.message,
    );
    await browser.close();

    expect(describeStepFailure({ assert: assertion }, message).actual).toContain("the page reports a failed payment");
  });
});
