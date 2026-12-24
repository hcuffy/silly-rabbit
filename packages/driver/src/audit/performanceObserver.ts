import {
  evaluateOversizedAsset,
  evaluatePageMetrics,
  evaluateSlowRequest,
  originOf,
  redactUrl,
  type AuditSignal,
  type PagePerformanceSample,
  type PerformanceThresholds,
} from "@silly-rabbit/engine";
import type { Page, Request, Response } from "playwright";
import { parseBrowserMetrics, type BrowserMetricsReading, PERFORMANCE_PROBE_INSTALL_SCRIPT, PERFORMANCE_PROBE_READ_SCRIPT } from "./browserProbes.js";
import { pageUrlOf } from "./requestContext.js";
import { createSignalCollector } from "./signalCollector.js";

export interface PerformanceCollection {
  signals: AuditSignal[];
  sample?: PagePerformanceSample;
}

export interface PerformanceObserverHandle {
  collect(): Promise<PerformanceCollection>;
}

const STREAMING_RESOURCE_TYPES: ReadonlySet<string> = new Set(["eventsource", "websocket"]);
const CRITICAL_RESOURCE_TYPES: ReadonlySet<string> = new Set(["script", "stylesheet", "font"]);

function isFailedSubresource(page: Page, response: Response): boolean {
  const request = response.request();
  if (response.status() < 400 || request.resourceType() === "document") {
    return false;
  }
  const sameOrigin = originOf(request.url()) === originOf(page.url());
  return sameOrigin || CRITICAL_RESOURCE_TYPES.has(request.resourceType());
}

export async function attachPerformanceObserver(page: Page, thresholds: PerformanceThresholds): Promise<PerformanceObserverHandle> {
  await page.addInitScript(PERFORMANCE_PROBE_INSTALL_SCRIPT);

  const collector = createSignalCollector();
  const failedSubresourceKeys = new Set<string>();
  const sampledDocuments = new Set<number>();
  let slowRequestCount = 0;
  let oversizedAssetCount = 0;
  let failedSubresourceCount = 0;

  const inspectFinishedRequest = async (request: Request): Promise<void> => {
    if (STREAMING_RESOURCE_TYPES.has(request.resourceType())) {
      return;
    }
    const { responseEnd } = request.timing();
    const { responseBodySize } = await request.sizes();
    const timing = {
      method: request.method(),
      url: request.url(),
      pageUrl: pageUrlOf(page, request),
      durationMs: responseEnd >= 0 ? responseEnd : undefined,
      bodyBytes: responseBodySize,
    };
    if (collector.record(evaluateSlowRequest(timing, thresholds))) {
      slowRequestCount += 1;
    }
    if (collector.record(evaluateOversizedAsset(timing, thresholds))) {
      oversizedAssetCount += 1;
    }
  };

  page.on("requestfinished", (request) => {
    collector.track(inspectFinishedRequest(request));
  });

  page.on("response", (response) => {
    if (!isFailedSubresource(page, response)) {
      return;
    }
    const key = `${redactUrl(response.url())}:${response.status()}`;
    if (!failedSubresourceKeys.has(key)) {
      failedSubresourceKeys.add(key);
      failedSubresourceCount += 1;
    }
  });

  const readUnsampledDocument = async (): Promise<BrowserMetricsReading | undefined> => {
    const reading = parseBrowserMetrics(await page.evaluate(PERFORMANCE_PROBE_READ_SCRIPT));
    return reading && !sampledDocuments.has(reading.documentId) ? reading : undefined;
  };

  return {
    async collect() {
      await collector.settle();
      const documentReading = await readUnsampledDocument().catch(() => undefined);
      if (documentReading) {
        sampledDocuments.add(documentReading.documentId);
      }
      const signals = [
        ...collector.drain(),
        ...(documentReading ? evaluatePageMetrics({ url: page.url(), ...documentReading.metrics }, thresholds) : []),
      ];
      const counts = { slowRequestCount, oversizedAssetCount, failedSubresourceCount };
      slowRequestCount = 0;
      oversizedAssetCount = 0;
      failedSubresourceCount = 0;
      const hasCounts = Object.values(counts).some((count) => count > 0);
      if (!documentReading && !hasCounts) {
        return { signals };
      }
      return { signals, sample: { url: page.url(), ...documentReading?.metrics, ...counts } };
    },
  };
}
