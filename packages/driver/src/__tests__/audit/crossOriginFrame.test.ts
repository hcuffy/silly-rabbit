import { DEFAULT_AUDIT_CONFIG } from "@silly-rabbit/shared";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachAudit } from "../../audit/auditHandle.js";
import { startAuditTargetServer, type AuditTargetServer } from "../auditTargetServer.js";

describe("requests made inside a cross-origin iframe are attributed to the top-level page (real chromium)", () => {
  let browser: Browser;
  let topLevel: AuditTargetServer;
  let widget: AuditTargetServer;

  beforeAll(async () => {
    browser = await chromium.launch();
    topLevel = await startAuditTargetServer();
    widget = await startAuditTargetServer();
  });

  afterAll(async () => {
    await browser.close();
    await topLevel.close();
    await widget.close();
  });

  it("gives an oversized asset loaded by the iframe the top-level page origin", async () => {
    const widgetOrigin = widget.baseUrl.replace("127.0.0.1", "localhost");
    const page = await browser.newPage();
    const audit = await attachAudit(page, { ...DEFAULT_AUDIT_CONFIG, maxAssetBytes: 100_000 });
    await page.goto(`${topLevel.baseUrl}/embed?src=${encodeURIComponent(`${widgetOrigin}/frame`)}`);
    await page.waitForLoadState("networkidle");
    const collection = await audit?.collect();
    const oversized = (collection?.signals ?? []).filter((signal) => signal.rule === "oversized-asset");

    expect(oversized).toHaveLength(1);
    expect(oversized[0]?.signature).toContain(widgetOrigin);
    expect(oversized[0]?.origin).toBe(topLevel.baseUrl);
    await page.close();
  });

  it("gives mixed content requested by an https iframe the top-level page origin", async () => {
    const page = await browser.newPage();
    await page.route("https://top.test/**", (route) =>
      route.fulfill({ contentType: "text/html", body: '<h1>Top</h1><iframe src="https://widget.test/frame"></iframe>' }),
    );
    await page.route("https://widget.test/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<h1>Widget</h1><img src="http://insecure.test/pixel.png"><script src="http://insecure.test/lib.js"></script>',
      }),
    );
    await page.route("http://insecure.test/**", (route) => route.fulfill({ contentType: "image/png", body: "" }));
    const audit = await attachAudit(page, DEFAULT_AUDIT_CONFIG);
    await page.goto("https://top.test/");
    await page.waitForLoadState("networkidle");
    const collection = await audit?.collect();
    const mixed = (collection?.signals ?? []).filter((signal) => signal.rule === "mixed-content");

    expect(mixed.length).toBeGreaterThan(0);
    expect(mixed.every((signal) => signal.origin === "https://top.test")).toBe(true);
    await page.close();
  });
});
