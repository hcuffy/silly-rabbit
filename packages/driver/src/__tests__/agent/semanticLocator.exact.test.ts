import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveTarget } from "../../agent/semanticLocator.js";

const TIMEOUT_MS = 2_000;

describe("resolveTarget — exact, visible matches (real chromium)", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
  });

  afterAll(async () => {
    await browser.close();
  });

  it("does not collide a name with a longer name that contains it", async () => {
    await page.setContent('<button id="draft">Save draft</button><button id="save">Save</button>');

    const locator = await resolveTarget(page, { by: "role", role: "button", value: "Save" }, TIMEOUT_MS);

    expect(await locator.getAttribute("id")).toBe("save");
  });

  it("refuses a name that only partially matches", async () => {
    await page.setContent("<button>Save draft</button>");

    await expect(resolveTarget(page, { by: "role", role: "button", value: "Save" }, 500)).rejects.toThrow("no visible element");
  });

  it("skips a hidden first match", async () => {
    await page.setContent('<button style="visibility:hidden">Open</button><button id="visible">Open</button>');

    const locator = await resolveTarget(page, { by: "text", value: "Open" }, TIMEOUT_MS);

    expect(await locator.getAttribute("id")).toBe("visible");
  });
});
