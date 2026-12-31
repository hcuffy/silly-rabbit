import type { AuditSignal } from "@silly-rabbit/engine";

export interface SignalCollector {
  record(signal: AuditSignal | undefined): boolean;
  track(work: Promise<void>): void;
  settle(): Promise<void>;
  drain(): AuditSignal[];
}

export function createSignalCollector(): SignalCollector {
  const reportedSignatures = new Set<string>();
  const inFlight = new Set<Promise<void>>();
  let pending: AuditSignal[] = [];

  return {
    record(signal) {
      if (!signal) {
        return false;
      }
      const reportKey = signal.route === undefined ? signal.signature : `${signal.signature} ${signal.route}`;
      if (reportedSignatures.has(reportKey)) {
        return false;
      }
      reportedSignatures.add(reportKey);
      pending.push(signal);
      return true;
    },
    track(work) {
      const guarded = work.catch(() => undefined).finally(() => inFlight.delete(guarded));
      inFlight.add(guarded);
    },
    async settle() {
      await Promise.allSettled([...inFlight]);
    },
    drain() {
      const drained = pending;
      pending = [];
      return drained;
    },
  };
}
