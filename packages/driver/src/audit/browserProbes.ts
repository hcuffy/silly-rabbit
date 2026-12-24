import { z } from "zod";
import type { PageMetrics } from "@silly-rabbit/engine";

export const PERFORMANCE_PROBE_INSTALL_SCRIPT = `(() => {
  const probe = { lcpMs: undefined, cls: 0 };
  Object.defineProperty(window, "__sillyRabbitPerformanceProbe", { value: probe, enumerable: false });
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        probe.lcpMs = entry.startTime;
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch (error) {}
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) {
          probe.cls += entry.value;
        }
      }
    }).observe({ type: "layout-shift", buffered: true });
  } catch (error) {}
})();`;

export const PERFORMANCE_PROBE_READ_SCRIPT = `(() => {
  const navigation = performance.getEntriesByType("navigation")[0];
  const paint = performance.getEntriesByName("first-contentful-paint")[0];
  const probe = window.__sillyRabbitPerformanceProbe;
  return {
    documentId: performance.timeOrigin,
    ttfbMs: navigation ? navigation.responseStart : undefined,
    fcpMs: paint ? paint.startTime : undefined,
    lcpMs: probe ? probe.lcpMs : undefined,
    cls: probe ? probe.cls : undefined,
    domContentLoadedMs: navigation ? navigation.domContentLoadedEventEnd : undefined,
    loadMs: navigation ? navigation.loadEventEnd : undefined,
  };
})()`;

const optionalMeasurement = z.number().optional();

const BrowserMetricsSchema = z.object({
  documentId: z.number(),
  ttfbMs: optionalMeasurement,
  fcpMs: optionalMeasurement,
  lcpMs: optionalMeasurement,
  cls: optionalMeasurement,
  domContentLoadedMs: optionalMeasurement,
  loadMs: optionalMeasurement,
});

export interface BrowserMetricsReading {
  documentId: number;
  metrics: PageMetrics;
}

function positiveOnly(value: number | undefined): number | undefined {
  return value !== undefined && value > 0 ? value : undefined;
}

export function parseBrowserMetrics(raw: unknown): BrowserMetricsReading | undefined {
  const parsed = BrowserMetricsSchema.safeParse(raw);
  if (!parsed.success) {
    return undefined;
  }
  const { documentId, ttfbMs, fcpMs, lcpMs, cls, domContentLoadedMs, loadMs } = parsed.data;
  return {
    documentId,
    metrics: {
      ttfbMs: positiveOnly(ttfbMs),
      fcpMs: positiveOnly(fcpMs),
      lcpMs: positiveOnly(lcpMs),
      cls,
      domContentLoadedMs: positiveOnly(domContentLoadedMs),
      loadMs: positiveOnly(loadMs),
    },
  };
}
