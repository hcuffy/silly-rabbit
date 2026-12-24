import { DEFAULT_AUDIT_CONFIG } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachAudit } from "../../audit/auditHandle.js";

const TRACE = "Error: boom\n    at run (/srv/app/server.js:10:5)\n    at main (/srv/app/server.js:20:1)";

describe("security observer 5xx body inspection (real chromium, routed)", () => {
  let browser: Browser;
  let page: Page;
  let bodyReads: string[];

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
    bodyReads = [];
    await page.route("http://errors.test/**", async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/") {
        await route.fulfill({
          contentType: "text/html",
          body: '<h1>Errors</h1><script>fetch("/binary").catch(() => 0); fetch("/json").catch(() => 0);</script>',
        });
        return;
      }
      bodyReads.push(pathname);
      const contentType = pathname === "/binary" ? "image/png" : "application/json";
      await route.fulfill({ status: 500, contentType, body: TRACE });
    });
  });

  afterAll(async () => {
    await browser.close();
  });

  it("reports a stack trace in a json 5xx but ignores the same bytes served as a binary type", async () => {
    const audit = await attachAudit(page, DEFAULT_AUDIT_CONFIG);
    await page.goto("http://errors.test/");
    await page.waitForLoadState("networkidle");
    const collection = await audit?.collect();
    const traceSignatures = (collection?.signals ?? []).filter((signal) => signal.rule === "stack-trace-exposed").map((signal) => signal.signature);

    expect(bodyReads.sort()).toEqual(["/binary", "/json"]);
    expect(traceSignatures).toHaveLength(1);
    expect(traceSignatures[0]).toContain("/json");
  });
});
