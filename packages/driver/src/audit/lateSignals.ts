import type { CapturedObservation, PagePerformanceSample } from "@silly-rabbit/engine";
import type { AuditHandle } from "./auditHandle.js";

function mergeSamples(earlier: PagePerformanceSample, later: PagePerformanceSample): PagePerformanceSample {
  return {
    ...later,
    ...earlier,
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
  if (collection.performanceSample) {
    last.performanceSample = last.performanceSample
      ? mergeSamples(last.performanceSample, collection.performanceSample)
      : collection.performanceSample;
  }
}
