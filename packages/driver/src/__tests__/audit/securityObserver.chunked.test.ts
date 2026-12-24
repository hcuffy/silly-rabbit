import { DEFAULT_AUDIT_CONFIG } from "@silly-rabbit/shared";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachAudit } from "../../audit/auditHandle.js";
import { startAuditTargetServer, type AuditTargetServer } from "../auditTargetServer.js";

describe("security observer on a chunked 5xx without content-length (real chromium)", () => {
  let browser: Browser;
  let target: AuditTargetServer;

  beforeAll(async () => {
    browser = await chromium.launch();
    target = await startAuditTargetServer();
  });

  afterAll(async () => {
    await browser.close();
    await target.close();
  });

  it("inspects only a bounded prefix of a multi-megabyte body and still finds the trace", async () => {
    const page = await browser.newPage();
    const audit = await attachAudit(page, DEFAULT_AUDIT_CONFIG);
    await page.goto(`${target.baseUrl}/missing`);
    await page.evaluate(() => fetch("/api/chunked-boom").then((response) => response.text()));
    const collection = await audit?.collect();

    const traceSignals = (collection?.signals ?? []).filter(
      (signal) => signal.rule === "stack-trace-exposed" && signal.signature.includes("/api/chunked-boom"),
    );
    expect(traceSignals).toHaveLength(1);
    expect(traceSignals[0]?.rule).toBe("stack-trace-exposed");
    expect(traceSignals[0]?.origin).toBe(target.baseUrl);
    await page.close();
  });
});
