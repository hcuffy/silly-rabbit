import { launchChromium } from "@silly-rabbit/driver";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { executeAccessibilityCheck } from "../accessibilityCheck.js";

describe("executeAccessibilityCheck (real chromium)", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await launchChromium();
  });

  afterAll(async () => {
    await browser.close();
  });

  it("returns an explorer finding per violated rule", async () => {
    const page = await browser.newPage();
    await page.route("http://a11y.local/**", (route) =>
      route.fulfill({ contentType: "text/html", body: '<html lang="en"><title>T</title><main><h1>T</h1><button></button></main></html>' }),
    );
    await page.goto("http://a11y.local/");

    const { findings, isIncomplete } = await executeAccessibilityCheck({ page, runId: "run-1", featureId: "home" });

    expect(isIncomplete).toBe(false);
    expect(findings).toContainEqual(
      expect.objectContaining({ type: "ACCESSIBILITY", origin: "explorer", featureId: "home", severity: "CRITICAL", status: "NEW" }),
    );
    await page.close();
  });

  it("reports a failed scan as incomplete rather than clean", async () => {
    const page = await browser.newPage();
    await page.route("http://a11y.local/**", (route) => route.fulfill({ contentType: "text/html", body: "<main><button></button></main>" }));
    await page.goto("http://a11y.local/");
    vi.spyOn(page.context(), "newCDPSession").mockRejectedValue(new Error("protocol closed"));

    const result = await executeAccessibilityCheck({ page, runId: "run-1", featureId: "home" });

    expect(result).toEqual({ findings: [], isIncomplete: true });
    await page.close();
  });
});
