import type { ActionStep } from "@silly-rabbit/format";
import { SafetyViolation } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { performStep, type StepContext } from "../authored/performStep.js";

const ORIGIN = "http://fixture.test";

const PAGE = `
<select aria-label="Plan"><option>Keep</option><option>Delete account</option></select>
<select aria-label="Jump"><option value="/">Home</option><option value="/items/delete">Next</option></select>
<label><input type="radio" name="fate" checked>Keep account</label>
<label><input type="radio" name="fate">Delete account</label>
<a href="/items/delete">Continue</a>
`;

describe("authored step guard paths", () => {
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
    await page.route(`${ORIGIN}/**`, (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><body>${PAGE}</body>` }));
    await page.goto(ORIGIN);
  });

  function run(step: ActionStep): Promise<void> {
    const context: StepContext = {
      page,
      baseUrl: ORIGIN,
      timeoutMs: 2000,
      navigationTimeoutMs: 5000,
      allowedHosts: ["fixture.test"],
      productionUrlPatterns: [],
    };
    return performStep(context, step, {});
  }

  it.each<[string, ActionStep]>([
    ["a destructive option", { select: { target: "Plan", option: "Delete account" } }],
    ["an option whose value is a destructive url", { select: { target: "Jump", option: "Next" } }],
    ["a destructive navigation", { navigate: "/items/delete" }],
    ["a link to a destructive url", { click: "Continue" }],
    ["ArrowDown on a radio group", { press: { key: "ArrowDown", target: "Keep account" } }],
    ["a typed character on a select", { press: { key: "D", target: "Plan" } }],
  ])("refuses %s", async (_label, step) => {
    await expect(run(step)).rejects.toThrow(SafetyViolation);
    expect(page.url()).toBe(`${ORIGIN}/`);
    expect(await page.getByLabel("Plan").inputValue()).toBe("Keep");
    expect(await page.getByLabel("Keep account").isChecked()).toBe(true);
  });

  it("still allows Tab on a radio group", async () => {
    await expect(run({ press: { key: "Tab", target: "Keep account" } })).resolves.toBeUndefined();
  });
});
