import { DEFAULT_AUDIT_CONFIG } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { evaluateOversizedAsset, evaluatePageMetrics, evaluateSlowRequest, summarizePerformance } from "../../audit/performanceRules.js";
import type { PagePerformanceSample } from "../../audit/auditSignal.js";

const thresholds = DEFAULT_AUDIT_CONFIG;
const PAGE = "https://a.test/orders";

describe("evaluatePageMetrics", () => {
  it("flags TTFB above 800 ms, LCP above 2500 ms and CLS above 0.1", () => {
    const rules = evaluatePageMetrics({ url: PAGE, ttfbMs: 801, lcpMs: 2501, cls: 0.11 }, thresholds).map((signal) => signal.rule);
    expect(rules).toEqual(["slow-ttfb", "poor-lcp", "poor-cls"]);
  });

  it("does not flag values exactly at the threshold or metrics that were not measured", () => {
    expect(evaluatePageMetrics({ url: PAGE, ttfbMs: 800, lcpMs: 2500, cls: 0.1 }, thresholds)).toEqual([]);
    expect(evaluatePageMetrics({ url: PAGE }, thresholds)).toEqual([]);
  });

  it("honours configured thresholds", () => {
    const strict = { ...thresholds, slowTtfbMs: 100, poorLcpMs: 500, poorCls: 0.01 };
    expect(evaluatePageMetrics({ url: PAGE, ttfbMs: 150, lcpMs: 600, cls: 0.02 }, strict)).toHaveLength(3);
  });

  it("keeps signatures free of measured numbers so recurring findings dedupe across runs", () => {
    const first = evaluatePageMetrics({ url: PAGE, ttfbMs: 900 }, thresholds)[0];
    const second = evaluatePageMetrics({ url: PAGE, ttfbMs: 1500 }, thresholds)[0];
    expect(first?.signature).toBe(second?.signature);
  });
});

describe("evaluatePageMetrics page scoping", () => {
  it("scopes page metric signatures to the page so two slow pages stay two findings", () => {
    const first = evaluatePageMetrics({ url: "https://a.test/orders", ttfbMs: 900 }, thresholds)[0];
    const second = evaluatePageMetrics({ url: "https://a.test/billing?token=zzz", ttfbMs: 900 }, thresholds)[0];

    expect(first?.signature).not.toBe(second?.signature);
    expect(second?.signature).not.toContain("zzz");
    expect(second?.origin).toBe("https://a.test");
  });
});

describe("evaluateSlowRequest", () => {
  it("flags requests slower than PERF_SLOW_REQUEST_MS (default 2000)", () => {
    const signal = evaluateSlowRequest(
      { method: "GET", url: "https://a.test/api/slow?token=zzz", pageUrl: "https://a.test/page", durationMs: 2001 },
      thresholds,
    );
    expect(signal?.rule).toBe("slow-request");
    expect(signal?.summary).not.toContain("zzz");
  });

  it("ignores fast requests and requests without timing", () => {
    expect(
      evaluateSlowRequest({ method: "GET", url: "https://a.test/", pageUrl: "https://a.test/page", durationMs: 2000 }, thresholds),
    ).toBeUndefined();
    expect(evaluateSlowRequest({ method: "GET", url: "https://a.test/", pageUrl: "https://a.test/page" }, thresholds)).toBeUndefined();
  });

  it("collapses trailing numeric ids so the same endpoint dedupes", () => {
    const first = evaluateSlowRequest({ method: "GET", url: "https://a.test/items/1", pageUrl: "https://a.test/page", durationMs: 3000 }, thresholds);
    const second = evaluateSlowRequest(
      { method: "GET", url: "https://a.test/items/2", pageUrl: "https://a.test/page", durationMs: 3000 },
      thresholds,
    );
    expect(first?.signature).toBe(second?.signature);
  });
});

describe("evaluateOversizedAsset", () => {
  it("flags bodies above PERF_MAX_ASSET_BYTES (default 1 MiB)", () => {
    expect(
      evaluateOversizedAsset({ method: "GET", url: "https://a.test/app.js", pageUrl: "https://a.test/page", bodyBytes: 1_048_577 }, thresholds)?.rule,
    ).toBe("oversized-asset");
    expect(
      evaluateOversizedAsset({ method: "GET", url: "https://a.test/app.js", pageUrl: "https://a.test/page", bodyBytes: 1_048_576 }, thresholds),
    ).toBeUndefined();
  });
});

describe("summarizePerformance", () => {
  const first: PagePerformanceSample = {
    url: "https://a.test/",
    ttfbMs: 100,
    fcpMs: 300,
    lcpMs: 900,
    cls: 0.02,
    slowRequestCount: 1,
    oversizedAssetCount: 0,
    failedSubresourceCount: 2,
  };
  const second: PagePerformanceSample = {
    url: "https://a.test/b",
    ttfbMs: 400,
    lcpMs: 3000,
    cls: 0.3,
    slowRequestCount: 0,
    oversizedAssetCount: 1,
    failedSubresourceCount: 0,
  };

  it("returns undefined when nothing was sampled", () => {
    expect(summarizePerformance([])).toBeUndefined();
  });

  it("reports page count, worst metrics and summed counters", () => {
    expect(summarizePerformance([first, second])).toEqual({
      pagesMeasured: 2,
      worstTtfbMs: 400,
      worstFcpMs: 300,
      worstLcpMs: 3000,
      worstCls: 0.3,
      slowRequestCount: 1,
      oversizedAssetCount: 1,
      failedSubresourceCount: 2,
    });
  });

  it("does not count counter-only samples as measured pages", () => {
    const summary = summarizePerformance([{ url: "https://a.test/", slowRequestCount: 1, oversizedAssetCount: 0, failedSubresourceCount: 0 }]);
    expect(summary).toMatchObject({ pagesMeasured: 0, slowRequestCount: 1 });
    expect(summary).not.toHaveProperty("worstTtfbMs");
  });
});

describe("request signals are attributed to the visited page origin", () => {
  const crossOrigin = { method: "GET", url: "https://api.example.com/slow?token=zzz", pageUrl: "https://app.example.com/home" };

  it("slow-request and oversized-asset use the page origin, not the request origin", () => {
    const slow = evaluateSlowRequest({ ...crossOrigin, durationMs: 5000 }, thresholds);
    const oversized = evaluateOversizedAsset({ ...crossOrigin, bodyBytes: 5_000_000 }, thresholds);

    expect(slow?.origin).toBe("https://app.example.com");
    expect(oversized?.origin).toBe("https://app.example.com");
    expect(slow?.signature).toContain("https://api.example.com/slow");
    expect(slow?.signature).not.toContain("zzz");
  });
});
