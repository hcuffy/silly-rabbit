import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { observePage } from "../../agent/ariaObservation.js";
import { FIXTURE_BASE_URL, FIXTURE_HTML, installAgentFixture } from "./agentFixtureSite.js";

describe("observePage (real chromium, fixture without data-testid)", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    const context = await browser.newContext();
    await installAgentFixture(context);
    page = await context.newPage();
  });

  afterAll(async () => {
    await browser.close();
  });

  it("the fixture really contains no data-testid attribute", () => {
    expect(FIXTURE_HTML).not.toContain("data-testid");
    expect(FIXTURE_HTML).not.toContain("data-test-id");
  });

  it("extracts a compact ARIA snapshot with roles and accessible names", async () => {
    await page.goto(FIXTURE_BASE_URL);
    const observation = await observePage(page, { includeScreenshot: false });

    expect(observation.aria.text).toContain('heading "Sign in"');
    expect(observation.aria.text).toContain('textbox "Email"');
    expect(observation.aria.text).toContain('textbox "Password"');
    expect(observation.aria.text).toContain('button "Sign in"');
    expect(observation.aria.text).not.toContain("<");
    expect(observation.aria.truncated).toBe(false);
    expect(observation.aria.ambiguous).toBe(false);
    expect(observation.title).toBe("Sign in");
    expect(observation.screenshotBase64).toBeUndefined();
  });

  it("is far smaller than the raw HTML it replaces", async () => {
    await page.goto(FIXTURE_BASE_URL);
    const observation = await observePage(page, { includeScreenshot: false });
    const rawHtml = await page.content();
    expect(observation.aria.text.length).toBeLessThan(rawHtml.length);
  });

  it("bounds the snapshot to the configured token budget and marks the truncation", async () => {
    await page.goto(`${FIXTURE_BASE_URL}/dashboard`);
    const observation = await observePage(page, { includeScreenshot: false, tokenBudget: 40 });
    expect(observation.aria.truncated).toBe(true);
    expect(observation.aria.text).toContain("TRUNCATED");
    expect(observation.aria.estimatedTokens).toBeLessThanOrEqual(45);
  });

  it("only attaches a screenshot when vision is requested", async () => {
    await page.goto(FIXTURE_BASE_URL);
    const observation = await observePage(page, { includeScreenshot: true });
    expect(observation.screenshotBase64?.length ?? 0).toBeGreaterThan(100);
  });

  it("flags a page with no interactive ARIA content as ambiguous so the caller can fall back to vision", async () => {
    await page.goto(`${FIXTURE_BASE_URL}/canvas`);
    const observation = await observePage(page, { includeScreenshot: false });
    expect(observation.aria.ambiguous).toBe(true);
  });
});
