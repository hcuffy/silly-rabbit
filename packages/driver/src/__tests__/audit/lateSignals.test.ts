import type { CapturedObservation } from "@silly-rabbit/engine";
import { DEFAULT_AUDIT_CONFIG } from "@silly-rabbit/shared";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachAudit, type AuditHandle } from "../../audit/auditHandle.js";
import { flushLateAudit } from "../../audit/lateSignals.js";
import { attachCapture, captureObservation } from "../../capture.js";
import { startAuditTargetServer, type AuditTargetServer } from "../auditTargetServer.js";

function observation(overrides: Partial<CapturedObservation> = {}): CapturedObservation {
  return { url: "https://a.test/", ariaSnapshot: '- heading "A"', ...overrides };
}

function fakeAudit(collection: Awaited<ReturnType<AuditHandle["collect"]>>): AuditHandle {
  return { collect: () => Promise.resolve(collection) };
}

describe("flushLateAudit", () => {
  const lateSignal = {
    category: "SECURITY",
    rule: "csp-missing",
    origin: "https://a.test",
    severity: "MEDIUM",
    signature: "late",
    summary: "late",
  } as const;

  it("appends late signals to the final observation and merges counters into its sample", async () => {
    const last = observation({
      auditSignals: [{ ...lateSignal, signature: "early" }],
      performanceSample: { url: "https://a.test/", ttfbMs: 100, slowRequestCount: 1, oversizedAssetCount: 0, failedSubresourceCount: 0 },
    });

    await flushLateAudit(
      [observation(), last],
      fakeAudit({
        signals: [lateSignal],
        performanceSample: { url: "https://a.test/", slowRequestCount: 2, oversizedAssetCount: 1, failedSubresourceCount: 3 },
      }),
    );

    expect(last.auditSignals?.map((signal) => signal.signature)).toEqual(["early", "late"]);
    expect(last.performanceSample).toMatchObject({ ttfbMs: 100, slowRequestCount: 3, oversizedAssetCount: 1, failedSubresourceCount: 3 });
  });

  it("keeps defined late metrics when the earlier sample carries explicit undefined values", async () => {
    const last = observation({
      performanceSample: {
        url: "https://a.test/",
        ttfbMs: undefined,
        lcpMs: 4000,
        slowRequestCount: 0,
        oversizedAssetCount: 0,
        failedSubresourceCount: 0,
      },
    });

    await flushLateAudit(
      [last],
      fakeAudit({
        signals: [],
        performanceSample: {
          url: "https://a.test/",
          ttfbMs: 300,
          lcpMs: 100,
          slowRequestCount: 1,
          oversizedAssetCount: 0,
          failedSubresourceCount: 0,
        },
      }),
    );

    expect(last.performanceSample).toMatchObject({ ttfbMs: 300, lcpMs: 4000, slowRequestCount: 1 });
  });

  it("does nothing without observations, without an audit handle, or when collection fails", async () => {
    const last = observation();
    await flushLateAudit([], fakeAudit({ signals: [lateSignal] }));
    await flushLateAudit([last], undefined);
    await flushLateAudit([last], { collect: () => Promise.reject(new Error("page closed")) });

    expect(last.auditSignals).toBeUndefined();
  });
});

describe("late audit signals after the last capture (real chromium)", () => {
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

  it("flushes a 5xx stack trace that arrives after the final captureObservation", async () => {
    const page = await browser.newPage();
    const audit = await attachAudit(page, DEFAULT_AUDIT_CONFIG);
    const handle = attachCapture(page, audit);
    await page.goto(target.baseUrl);
    await page.waitForLoadState("networkidle");
    const captured = await captureObservation(page, handle);
    expect(captured.auditSignals?.some((signal) => signal.rule === "stack-trace-exposed")).toBe(true);
    expect(captured.auditSignals?.some((signal) => signal.signature.includes("/api/late-boom"))).toBe(false);

    await page.evaluate(() => fetch("/api/late-boom").catch(() => undefined));
    await flushLateAudit([captured], audit);

    expect(captured.auditSignals?.some((signal) => signal.signature.includes("/api/late-boom"))).toBe(true);
    await page.close();
  });
});
