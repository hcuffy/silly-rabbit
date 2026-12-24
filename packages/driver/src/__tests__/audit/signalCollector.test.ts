import type { AuditSignal } from "@silly-rabbit/engine";
import { describe, expect, it } from "vitest";
import { parseBrowserMetrics } from "../../audit/browserProbes.js";
import { createSignalCollector } from "../../audit/signalCollector.js";

function signal(signature: string): AuditSignal {
  return { category: "SECURITY", rule: "csp-missing", origin: "https://a.test", severity: "MEDIUM", signature, summary: "summary" };
}

describe("createSignalCollector", () => {
  it("records each signature once per collector lifetime, even across drains", () => {
    const collector = createSignalCollector();

    expect(collector.record(signal("a"))).toBe(true);
    expect(collector.record(signal("a"))).toBe(false);
    expect(collector.drain()).toHaveLength(1);
    expect(collector.record(signal("a"))).toBe(false);
    expect(collector.drain()).toEqual([]);
  });

  it("waits for tracked work and swallows its failures", async () => {
    const collector = createSignalCollector();
    collector.track(
      new Promise<void>((resolve) =>
        setTimeout(() => {
          collector.record(signal("late"));
          resolve();
        }, 20),
      ),
    );
    collector.track(Promise.reject(new Error("body unavailable")));

    await collector.settle();

    expect(collector.drain().map((recorded) => recorded.signature)).toEqual(["late"]);
  });
});

describe("parseBrowserMetrics", () => {
  it("keeps positive measurements and drops zeroed, not-yet-available ones", () => {
    const reading = parseBrowserMetrics({ documentId: 123.4, ttfbMs: 42, fcpMs: 0, lcpMs: 900, cls: 0, loadMs: 0 });

    expect(reading?.documentId).toBe(123.4);
    expect(reading?.metrics).toMatchObject({ ttfbMs: 42, lcpMs: 900, cls: 0 });
    expect(reading?.metrics.fcpMs).toBeUndefined();
    expect(reading?.metrics.loadMs).toBeUndefined();
  });

  it("returns undefined for unexpected page output", () => {
    expect(parseBrowserMetrics("nope")).toBeUndefined();
    expect(parseBrowserMetrics({ ttfbMs: 1 })).toBeUndefined();
  });
});
