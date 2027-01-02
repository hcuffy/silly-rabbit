import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAgentSession, type DriverAgentSession } from "../../agent/agentSession.js";
import { attachCapture } from "../../capture.js";

const PAGE = `<h1>Checkout</h1><p id="result">Order confirmed</p>
<button onclick="document.getElementById('result').textContent='Order placed'">Place</button>
<button onclick="fetch('/api/pay').then(() => { document.getElementById('result').textContent='Order placed' })">Pay</button>
<button onclick="throw new Error('boom')">Break</button>`;

describe("agent goal verification (real chromium)", () => {
  let browser: Browser;
  let page: Page;
  let session: DriverAgentSession;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  beforeEach(async () => {
    page = await browser.newPage();
    await page.route("http://shop.test/**", (route) =>
      route.request().url().endsWith("/api/pay") ? route.fulfill({ status: 500, body: "" }) : route.fulfill({ contentType: "text/html", body: PAGE }),
    );
    session = createAgentSession({ page, capture: attachCapture(page), baseUrl: "http://shop.test" });
    await page.goto("http://shop.test/");
  });

  const click = (value: string) => session.executeBatch([{ kind: "click", target: { by: "role", role: "button", value } }]);

  it("does not verify a goal claimed without any action, even when the start page already matches", async () => {
    const verification = await session.verifyEndState({ textVisible: "Order confirmed" });

    expect(verification.verified).toBe(false);
    expect(verification.notes.join(" ")).toContain("no action changed the page");
  });

  it("verifies after an action that changed the page", async () => {
    await click("Place");

    expect(await session.verifyEndState({ textVisible: "Order placed" })).toEqual({ verified: true, notes: [] });
  });

  it("keeps an HTTP 500 from an earlier batch against the goal", async () => {
    await click("Pay");
    await click("Place");
    const verification = await session.verifyEndState({ textVisible: "Order placed" });

    expect(verification.verified).toBe(false);
    expect(verification.notes.join(" ")).toContain("status >= 400");
  });

  it("keeps a page error from an earlier batch against the goal", async () => {
    await click("Break");
    await click("Place");

    expect((await session.verifyEndState({ textVisible: "Order placed" })).verified).toBe(false);
  });
});
