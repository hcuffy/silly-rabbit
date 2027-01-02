import type { SessionRecordingStep } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPageReset } from "../pageReset.js";
import { executeSessionReplayStep, type RunSighting, type SessionReplayStepInput } from "../sessionReplayExecutor.js";

const ORIGIN = "https://shop.invalid";

const PAGES: Record<string, string> = {
  "/": `<h1>Cart</h1><a href="/done">Checkout link</a><a href="#" onclick="return false">Broken link</a>
    <button onclick="document.body.insertAdjacentHTML('beforeend', '<p>Total $0.00</p>')">Add</button>`,
  "/done": "<h1>Done</h1>",
};

const click = (role: string, accessibleName: string): SessionRecordingStep => ({
  action: "click",
  selectorStrategy: "role",
  role,
  accessibleName,
  timestampOffsetMs: 0,
});

const navigate = (path: string): SessionRecordingStep => ({
  action: "navigate",
  selectorStrategy: "css",
  value: `${ORIGIN}${path}`,
  timestampOffsetMs: 100,
});

describe("session replay verifies what was recorded, real chromium", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  beforeEach(async () => {
    page = await browser.newPage();
    await page.route(`${ORIGIN}/**`, (route) =>
      route.fulfill({ contentType: "text/html", body: PAGES[new URL(route.request().url()).pathname] ?? "" }),
    );
    await page.goto(`${ORIGIN}/`);
  });

  function replay(step: SessionRecordingStep, runSightings = new Map<string, RunSighting>()) {
    const input: SessionReplayStepInput = {
      page,
      step,
      runSightings,
      runId: "run-1",
      charter: "charter",
      judge: {
        clientFactory: () => {
          throw new Error("no judge");
        },
      },
      targetTimeoutMs: 500,
      getBaseline: () => Promise.resolve(undefined),
      getExistingFinding: () => Promise.resolve(undefined),
    };
    return executeSessionReplayStep(input);
  }

  it("reports a missing recorded outcome and learns no baseline, for this and later steps", async () => {
    const runSightings = new Map<string, RunSighting>();
    const outcome = { headings: [], texts: ["Total $19.99"], hasAlert: false };

    const failed = await replay({ ...click("button", "Add"), outcome }, runSightings);
    const later = await replay(click("button", "Add"), runSightings);

    expect(failed.status).toBe("drift");
    expect(failed.newBaseline).toBeUndefined();
    expect(failed.findings[0]?.reasoning).toContain('text "Total $19.99" is missing');
    expect(later.newBaseline).toBeUndefined();
  });

  it("passes and learns a baseline when the recorded outcome appears", async () => {
    const outcome = { headings: ["Cart"], texts: ["Total $0.00"], hasAlert: false };

    const result = await replay({ ...click("button", "Add"), outcome });

    expect(result.status).toBe("executed");
    expect(result.newBaseline).toBeDefined();
  });

  it("reports a click that no longer navigates instead of loading the recorded URL", async () => {
    await replay(click("link", "Broken link"));

    const result = await replay(navigate("/done"));

    expect(result.status).toBe("drift");
    expect(page.url()).not.toContain("/done");
  });

  it("accepts a click that navigates to the recorded URL", async () => {
    await replay(click("link", "Checkout link"));

    const result = await replay(navigate("/done"));

    expect(result.status).toBe("executed");
  });

  it("restores a clean page before every check after the first", async () => {
    const reset = createPageReset(page);
    await reset();
    await page.getByRole("button").click();

    await reset();

    expect(await page.getByText("Total $0.00").count()).toBe(0);
  });
});
