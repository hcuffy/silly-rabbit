import type { ActionDescriptor } from "@silly-rabbit/driver";
import type { AnthropicLike } from "@silly-rabbit/engine";
import { assertNotDestructive, SafetyViolation, type SessionRecordingStep } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fillElement } from "../fillElement.js";
import { performResolvedActionClick } from "../happyPathExecutor.js";
import { crawlNavMap } from "../navMapCrawl.js";
import { pressRecordedKey } from "../replayKeyPress.js";
import { locateSection } from "../sectionLocate.js";
import { executeSessionReplayStep } from "../sessionReplayExecutor.js";

const ORIGIN = "http://fixture.test";

const PAGE = `
<nav><a href="/items/delete">Warehouse</a></nav>
<form action="/safe"><button formaction="/items/delete">Save</button></form>
<form action="/items/delete"><input aria-label="Amount"><button>Apply</button></form>
<div role="combobox" aria-label="Delete rows" tabindex="0">Open</div>
`;

const guard = (action: ActionDescriptor): void => assertNotDestructive(action);

const unusedJudge = (): AnthropicLike => ({
  messages: {
    create: () => Promise.reject(new Error("judge should not be called")),
  },
});

describe("explorer and replay destructive guard", () => {
  let browser: Browser;
  let page: Page;
  let requestedPaths: string[];

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  beforeEach(async () => {
    page = await browser.newPage();
    requestedPaths = [];
    await page.route(`${ORIGIN}/**`, (route) => {
      requestedPaths.push(new URL(route.request().url()).pathname);
      return route.fulfill({ contentType: "text/html", body: `<!doctype html><body>${PAGE}</body>` });
    });
    await page.goto(`${ORIGIN}/`);
    requestedPaths = [];
  });

  async function replay(step: SessionRecordingStep): Promise<string> {
    const result = await executeSessionReplayStep({
      page,
      step,
      runId: "run-1",
      charter: "guard",
      judge: { clientFactory: unusedJudge },
      getBaseline: () => Promise.resolve(undefined),
      getExistingFinding: () => Promise.resolve(undefined),
      onBeforeAction: guard,
    });
    return result.status;
  }

  it("section locate refuses a link to a destructive url", async () => {
    await expect(locateSection(page, "warehouse", { onBeforeAction: guard })).rejects.toThrow(SafetyViolation);
    expect(requestedPaths).toEqual([]);
  });

  it("nav map crawl skips a link to a destructive url", async () => {
    await crawlNavMap(page, { onBeforeAction: guard });
    expect(requestedPaths).not.toContain("/items/delete");
  });

  it("happy path refuses a button with a destructive formaction", async () => {
    const resolution = { status: "found" as const, element: { kind: "button" as const, accessibleName: "Save", role: "button" } };
    await expect(performResolvedActionClick(page, resolution, { onBeforeAction: guard })).rejects.toThrow(SafetyViolation);
    expect(requestedPaths).toEqual([]);
  });

  it("fill refuses a destructively named dropdown before opening it", async () => {
    const element = { kind: "dropdown" as const, accessibleName: "Delete rows", role: "combobox" };
    await expect(fillElement(page, element, { value: "All", onBeforeAction: guard })).rejects.toThrow(SafetyViolation);
  });

  it("replayed Enter refuses a form that posts to a destructive url", async () => {
    await expect(pressRecordedKey(page.getByLabel("Amount"), "Enter", guard)).rejects.toThrow(SafetyViolation);
    expect(requestedPaths).toEqual([]);
  });

  it("session replay refuses a recorded click on a link to a destructive url", async () => {
    const status = await replay({
      action: "click",
      selectorStrategy: "role",
      role: "link",
      accessibleName: "Warehouse",
      timestampOffsetMs: 0,
    });
    expect(status).toBe("error");
    expect(requestedPaths).toEqual([]);
  });

  it("session replay refuses a recorded navigation to a destructive url", async () => {
    expect(await replay({ action: "navigate", selectorStrategy: "role", value: `${ORIGIN}/items/delete`, timestampOffsetMs: 0 })).toBe("error");
    expect(requestedPaths).toEqual([]);
  });
});
