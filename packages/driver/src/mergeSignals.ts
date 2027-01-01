import type { AuditSignal, CapturedObservation } from "@silly-rabbit/engine";
import { mergeSamples } from "./audit/lateSignals.js";

type EventSignals = Pick<CapturedObservation, "consoleErrors" | "httpErrors" | "auditSignals" | "headerCheckedRoutes" | "performanceSample">;

function uniqueBy<Item>(items: Item[], key: (item: Item) => string): Item[] | undefined {
  const unique = [...new Map(items.map((item) => [key(item), item])).values()];
  return unique.length > 0 ? unique : undefined;
}

function auditKey({ category, origin, signature, route }: AuditSignal): string {
  return JSON.stringify([category, origin, signature, route]);
}

export function mergeEventSignals(earlier: EventSignals, later: EventSignals): EventSignals {
  const earlierEvents = (earlier.auditSignals ?? []).filter((signal) => signal.category !== "ACCESSIBILITY");
  const performanceSample =
    earlier.performanceSample && later.performanceSample
      ? mergeSamples(earlier.performanceSample, later.performanceSample)
      : (earlier.performanceSample ?? later.performanceSample);

  return {
    consoleErrors: uniqueBy([...(earlier.consoleErrors ?? []), ...(later.consoleErrors ?? [])], (message) => message),
    httpErrors: uniqueBy([...(earlier.httpErrors ?? []), ...(later.httpErrors ?? [])], ({ method, url, status }) => `${method} ${url} ${status}`),
    auditSignals: uniqueBy([...earlierEvents, ...(later.auditSignals ?? [])], auditKey),
    headerCheckedRoutes: uniqueBy([...(earlier.headerCheckedRoutes ?? []), ...(later.headerCheckedRoutes ?? [])], (route) => route),
    performanceSample,
  };
}
