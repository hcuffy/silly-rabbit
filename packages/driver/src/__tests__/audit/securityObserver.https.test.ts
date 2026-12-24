import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachAudit } from "../../audit/auditHandle.js";
import { DEFAULT_AUDIT_CONFIG } from "@silly-rabbit/shared";

describe("security observer on an https document (real chromium, routed)", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
    await page.route("https://secure.test/**", async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/") {
        await route.fulfill({
          contentType: "text/html",
          headers: { "set-cookie": "sessionid=top-secret-cookie; Path=/; Secure" },
          body: '<h1>Secure</h1><img src="http://insecure.test/pixel.png?key=hidden"><script src="http://insecure.test/lib.js?key=hidden"></script>',
        });
        return;
      }
      await route.fulfill({ status: 404, body: "" });
    });
    await page.route("http://insecure.test/**", (route) => route.fulfill({ status: 200, contentType: "image/png", body: "" }));
  });

  afterAll(async () => {
    await browser.close();
  });

  it("reports HSTS and the other missing headers and an insecure subresource, without the query string", async () => {
    const audit = await attachAudit(page, DEFAULT_AUDIT_CONFIG);
    await page.goto("https://secure.test/");
    await page.waitForLoadState("networkidle");
    const collection = await audit?.collect();
    const rules = collection?.signals.map((signal) => signal.rule) ?? [];

    expect(rules).toContain("hsts-missing");
    expect(rules).toContain("csp-missing");
    expect(rules).toContain("mixed-content");
    expect(JSON.stringify(collection)).not.toContain("hidden");
    expect(JSON.stringify(collection)).not.toContain("top-secret-cookie");
  });

  it("does not repeat a signal already reported earlier in the run", async () => {
    const audit = await attachAudit(page, DEFAULT_AUDIT_CONFIG);
    await page.goto("https://secure.test/");
    await page.waitForLoadState("networkidle");
    await audit?.collect();
    await page.goto("https://secure.test/");
    await page.waitForLoadState("networkidle");
    const second = await audit?.collect();

    expect(second?.signals.map((signal) => signal.rule) ?? []).not.toContain("csp-missing");
  });
});
