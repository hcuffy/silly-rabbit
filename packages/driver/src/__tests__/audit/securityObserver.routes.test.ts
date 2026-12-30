import { runEngineLoop, type CapturedObservation } from "@silly-rabbit/engine";
import { DEFAULT_AUDIT_CONFIG } from "@silly-rabbit/shared";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachAudit } from "../../audit/auditHandle.js";
import { attachCapture, captureObservation } from "../../capture.js";

const ORIGIN = "http://headers.local";

describe("security header differences between routes (real chromium)", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  it("records which routes were checked and which of them lack a header", async () => {
    const page = await browser.newPage();
    await page.route(`${ORIGIN}/**`, (route) => {
      const hardened = new URL(route.request().url()).pathname === "/";
      return route.fulfill({
        contentType: "text/html",
        headers: hardened ? { "referrer-policy": "no-referrer" } : {},
        body: "<h1>Page</h1>",
      });
    });
    const handle = attachCapture(page, await attachAudit(page, { ...DEFAULT_AUDIT_CONFIG, performanceEnabled: false }));

    const observations: CapturedObservation[] = [];
    for (const path of ["/", "/orders/17", "/orders/18?token=abc"]) {
      await page.goto(`${ORIGIN}${path}`);
      observations.push(await captureObservation(page, handle));
    }
    const output = await runEngineLoop({
      runId: "run-1",
      charter: "smoke check: headers",
      mode: "smoke",
      observations,
      existingBaselines: [],
      existingFindings: [],
      judge: {
        clientFactory: () => ({
          messages: {
            create: () => {
              throw new Error("audit findings must never reach the judge");
            },
          },
        }),
      },
      audit: DEFAULT_AUDIT_CONFIG,
    });

    expect(observations.map((observation) => observation.headerCheckedRoutes)).toEqual([
      [`${ORIGIN}/`],
      [`${ORIGIN}/orders/:id`],
      [`${ORIGIN}/orders/:id`],
    ]);
    const referrer = output.findings.filter((finding) => finding.audit?.rule === "referrer-policy-missing");
    expect(referrer).toHaveLength(1);
    expect(referrer[0]?.audit?.routes).toEqual([`${ORIGIN}/orders/:id`]);
    await page.close();
  }, 30_000);
});
