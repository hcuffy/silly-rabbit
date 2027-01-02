import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { attachSessionCapture } from "../sessionCapture.js";

const FIXTURE_URL = "https://fixture.local/";

describe("attachSessionCapture — recorded context, real chromium", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  async function record(html: string) {
    const page = await browser.newPage();
    await page.context().route(`${FIXTURE_URL}**`, (route) => route.fulfill({ contentType: "text/html", body: html }));
    const capture = await attachSessionCapture(page, new Date(), new URL(FIXTURE_URL).origin);
    await page.goto(FIXTURE_URL);
    return { page, capture };
  }

  it("records which of several identical controls was used", async () => {
    const row = (product: string): string => `<li><span>${product}</span><button>Add to cart</button></li>`;
    const { page, capture } = await record(`<ul>${row("Pear")}${row("Apple")}${row("Plum")}</ul>`);

    await page.getByRole("button").nth(1).click();

    await vi.waitFor(() => expect(capture.getSteps()[0]).toMatchObject({ matchIndex: 1, matchCount: 3, containerLabel: "Apple" }));
  });

  it("keeps prices and counts in outcomes but leaves out clock times", async () => {
    const markup = "<p>Total $19.99</p><p>3 items</p><p>Updated 12:45:10</p>";
    const { page, capture } = await record(`<button onclick="document.body.insertAdjacentHTML('beforeend', '${markup}')">Add</button>`);

    await page.getByRole("button").click();

    await vi.waitFor(() => expect(capture.getSteps()[0]?.outcome?.texts).toEqual(["Total $19.99", "3 items"]));
  });
});
