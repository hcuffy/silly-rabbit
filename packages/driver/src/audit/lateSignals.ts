import type { CapturedObservation, PagePerformanceSample } from "@silly-rabbit/engine";
import type { AuditHandle } from "./auditHandle.js";

function definedOnly(sample: PagePerformanceSample): Partial<PagePerformanceSample> {
  return Object.fromEntries(Object.entries(sample).filter(([, value]) => value !== undefined));
}

export function mergeSamples(earlier: PagePerformanceSample, later: PagePerformanceSample): PagePerformanceSample {
  return {
    ...definedOnly(later),
    ...definedOnly(earlier),
    url: earlier.url,
    slowRequestCount: earlier.slowRequestCount + later.slowRequestCount,
    oversizedAssetCount: earlier.oversizedAssetCount + later.oversizedAssetCount,
    failedSubresourceCount: earlier.failedSubresourceCount + later.failedSubresourceCount,
  };
}

export async function flushLateAudit(observations: readonly CapturedObservation[], audit: AuditHandle | undefined): Promise<void> {
  const last = observations.at(-1);
  if (!audit || !last) {
    return;
  }
  const collection = await audit.collect().catch(() => undefined);
  if (!collection) {
    return;
  }
  if (collection.signals.length > 0) {
    last.auditSignals = [...(last.auditSignals ?? []), ...collection.signals];
  }
  if (collection.headerCheckedRoutes && collection.headerCheckedRoutes.length > 0) {
    last.headerCheckedRoutes = [...(last.headerCheckedRoutes ?? []), ...collection.headerCheckedRoutes];
  }
  if (collection.performanceSample) {
    last.performanceSample = last.performanceSample
      ? mergeSamples(last.performanceSample, collection.performanceSample)
      : collection.performanceSample;
  }
}
