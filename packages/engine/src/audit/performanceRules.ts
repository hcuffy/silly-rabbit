import type { AuditConfig, PerformanceSummary } from "@silly-rabbit/shared";
import { normalizeUrl } from "../screenId.js";
import type { AuditSignal, PageMetrics, PagePerformanceSample } from "./auditSignal.js";
import { redactUrl } from "./urlRedaction.js";

export type PerformanceThresholds = Pick<AuditConfig, "slowRequestMs" | "maxAssetBytes" | "slowTtfbMs" | "poorLcpMs" | "poorCls">;

function performanceSignal(fields: Omit<AuditSignal, "category">): AuditSignal {
  return { category: "PERFORMANCE", ...fields };
}

export function evaluatePageMetrics(metrics: PageMetrics, thresholds: PerformanceThresholds): AuditSignal[] {
  const signals: AuditSignal[] = [];
  if (metrics.ttfbMs !== undefined && metrics.ttfbMs > thresholds.slowTtfbMs) {
    signals.push(
      performanceSignal({
        rule: "slow-ttfb",
        severity: "LOW",
        signature: "slow-ttfb",
        summary: `Time to first byte was ${Math.round(metrics.ttfbMs)} ms (threshold ${thresholds.slowTtfbMs} ms)`,
      }),
    );
  }
  if (metrics.lcpMs !== undefined && metrics.lcpMs > thresholds.poorLcpMs) {
    signals.push(
      performanceSignal({
        rule: "poor-lcp",
        severity: "MEDIUM",
        signature: "poor-lcp",
        summary: `Largest Contentful Paint was ${Math.round(metrics.lcpMs)} ms (threshold ${thresholds.poorLcpMs} ms)`,
      }),
    );
  }
  if (metrics.cls !== undefined && metrics.cls > thresholds.poorCls) {
    signals.push(
      performanceSignal({
        rule: "poor-cls",
        severity: "MEDIUM",
        signature: "poor-cls",
        summary: `Cumulative Layout Shift was ${metrics.cls.toFixed(3)} (threshold ${thresholds.poorCls})`,
      }),
    );
  }
  return signals;
}

export interface RequestTiming {
  method: string;
  url: string;
  durationMs?: number;
  bodyBytes?: number;
}

function toMebibytes(bytes: number): string {
  return (bytes / 1_048_576).toFixed(2);
}

function requestSignature(rule: string, timing: RequestTiming): string {
  const location = redactUrl(timing.url);
  const normalized = location.startsWith("http") ? normalizeUrl(location) : location;
  return `${rule}:${timing.method}:${normalized}`;
}

export function evaluateSlowRequest(timing: RequestTiming, thresholds: PerformanceThresholds): AuditSignal | undefined {
  if (timing.durationMs === undefined || timing.durationMs <= thresholds.slowRequestMs) {
    return undefined;
  }
  return performanceSignal({
    rule: "slow-request",
    severity: "MEDIUM",
    signature: requestSignature("slow-request", timing),
    summary: `${timing.method} ${redactUrl(timing.url)} took ${Math.round(timing.durationMs)} ms (threshold ${thresholds.slowRequestMs} ms)`,
  });
}

export function evaluateOversizedAsset(timing: RequestTiming, thresholds: PerformanceThresholds): AuditSignal | undefined {
  if (timing.bodyBytes === undefined || timing.bodyBytes <= thresholds.maxAssetBytes) {
    return undefined;
  }
  return performanceSignal({
    rule: "oversized-asset",
    severity: "MEDIUM",
    signature: requestSignature("oversized-asset", timing),
    summary: `${redactUrl(timing.url)} transferred ${toMebibytes(timing.bodyBytes)} MiB (threshold ${toMebibytes(thresholds.maxAssetBytes)} MiB)`,
  });
}

function hasAnyMetric(sample: PagePerformanceSample): boolean {
  return [sample.ttfbMs, sample.fcpMs, sample.lcpMs, sample.cls, sample.domContentLoadedMs, sample.loadMs].some((value) => value !== undefined);
}

function worstOf(values: ReadonlyArray<number | undefined>): number | undefined {
  const defined = values.filter((value): value is number => value !== undefined);
  return defined.length > 0 ? Math.max(...defined) : undefined;
}

export function summarizePerformance(samples: readonly PagePerformanceSample[]): PerformanceSummary | undefined {
  if (samples.length === 0) {
    return undefined;
  }
  const worstTtfbMs = worstOf(samples.map((sample) => sample.ttfbMs));
  const worstFcpMs = worstOf(samples.map((sample) => sample.fcpMs));
  const worstLcpMs = worstOf(samples.map((sample) => sample.lcpMs));
  const worstCls = worstOf(samples.map((sample) => sample.cls));
  return {
    pagesMeasured: samples.filter(hasAnyMetric).length,
    ...(worstTtfbMs === undefined ? {} : { worstTtfbMs }),
    ...(worstFcpMs === undefined ? {} : { worstFcpMs }),
    ...(worstLcpMs === undefined ? {} : { worstLcpMs }),
    ...(worstCls === undefined ? {} : { worstCls }),
    slowRequestCount: samples.reduce((total, sample) => total + sample.slowRequestCount, 0),
    oversizedAssetCount: samples.reduce((total, sample) => total + sample.oversizedAssetCount, 0),
    failedSubresourceCount: samples.reduce((total, sample) => total + sample.failedSubresourceCount, 0),
  };
}
