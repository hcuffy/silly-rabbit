import { assertNotDestructive, type AgentTarget } from "@silly-rabbit/shared";
import type { Browser, Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { executeActionBatch } from "../../agent/actionExecutor.js";
import { launchChromium } from "../../launchChromium.js";

describe("executeActionBatch guards the click target whatever role the model claims", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await launchChromium();
  });

  beforeEach(async () => {
    page = await browser.newPage();
  });

  afterEach(async () => {
    await page.close();
  });

  afterAll(async () => {
    await browser.close();
  });

  function clickOnce(target: AgentTarget): ReturnType<typeof executeActionBatch> {
    return executeActionBatch(
      {
        page,
        baseUrl: "http://target.local",
        actionTimeoutMs: 2000,
        visionAvailable: false,
        allowedKinds: new Set(["click"]),
        onBeforeAction: (action) => assertNotDestructive(action),
      },
      [{ kind: "click", target }],
    );
  }

  async function clickAndExpectBlocked(target: AgentTarget, markup: string): Promise<void> {
    await page.setContent(markup);

    const [outcome] = await clickOnce(target);

    expect(outcome).toMatchObject({ status: "blocked", guard: "DESTRUCTIVE_ACTION" });
    expect(await page.evaluate(() => "clicked" in window)).toBe(false);
  }

  it("never reaches a destructive element through an innocuous text fragment", async () => {
    await page.setContent(`<span onclick="window.clicked = true">Delete account</span>`);

    const [outcome] = await clickOnce({ by: "text", value: "account" });

    expect(outcome).toMatchObject({ status: "failed" });
    expect(await page.evaluate(() => "clicked" in window)).toBe(false);
  });

  it.each<[string, AgentTarget, string]>([
    ["an image inside a button", { by: "role", role: "button", value: "Delete account" }, `<button><img alt="Delete account"></button>`],
    [
      "an svg inside a button",
      { by: "role", role: "button", value: "Delete account" },
      `<button><svg role="img" aria-label="Delete account" width="20" height="20"></svg></button>`,
    ],
    [
      "a labelled span inside a button",
      { by: "role", role: "button", value: "Delete account" },
      `<button><span role="img" aria-label="Delete account">x</span></button>`,
    ],
    ["a treeitem around the matched text", { by: "text", value: "icon" }, `<div role="treeitem" aria-label="Delete account"><span>icon</span></div>`],
  ])("blocks %s", async (_case, target, markup) => {
    await clickAndExpectBlocked(target, `<div onclick="window.clicked = true">${markup}</div>`);
  });

  it("refuses a click target whose only name the guard cannot read", async () => {
    await clickAndExpectBlocked(
      { by: "role", role: "button", value: "account" },
      `<style>button::before { content: "account"; }</style><button onclick="window.clicked = true"></button>`,
    );
  });

  it.each([
    ["img", "Delete account", `<img alt="Delete account" width="20" height="20" onclick="window.clicked = true">`],
    ["cell", "Logout", `<table><tbody><tr><td onclick="window.clicked = true">Logout</td></tr></tbody></table>`],
    ["row", "Reset all data", `<table><tbody><tr onclick="window.clicked = true"><td>Reset all data</td></tr></tbody></table>`],
  ])("blocks role %s named %s", async (role, value, markup) => {
    await clickAndExpectBlocked({ by: "role", role, value }, markup);
  });
});
