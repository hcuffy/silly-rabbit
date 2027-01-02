import type { AuditSignal, PagePerformanceSample } from "@silly-rabbit/engine";
import type { AuditConfig } from "@silly-rabbit/shared";
import type { Page } from "playwright";
import { attachAccessibilityObserver } from "./accessibilityObserver.js";
import type { AccessibilityInspection } from "./accessibilityTypes.js";
import { attachPerformanceObserver, type PerformanceObserverHandle } from "./performanceObserver.js";
import { attachSecurityObserver, type SecurityObserver } from "./securityObserver.js";

export interface AuditCollection {
  signals: AuditSignal[];
  headerCheckedRoutes?: string[];
  performanceSample?: PagePerformanceSample;
}

export interface AuditHandle {
  collect(): Promise<AuditCollection>;
  inspect?(): Promise<AccessibilityInspection>;
}

export function attachAccessibilityAudit(page: Page): AuditHandle {
  const accessibility = attachAccessibilityObserver(page);
  return { collect: () => Promise.resolve({ signals: [] }), inspect: () => accessibility.inspect() };
}

export async function attachAudit(page: Page, config: AuditConfig): Promise<AuditHandle | undefined> {
  if (!config.securityEnabled && !config.performanceEnabled && !config.accessibilityEnabled) {
    return undefined;
  }
  const security: SecurityObserver | undefined = config.securityEnabled ? attachSecurityObserver(page) : undefined;
  const performance: PerformanceObserverHandle | undefined = config.performanceEnabled ? await attachPerformanceObserver(page, config) : undefined;

  const accessibility = config.accessibilityEnabled ? attachAccessibilityObserver(page) : undefined;

  return {
    inspect: async () => (await accessibility?.inspect()) ?? { signals: [], isIncomplete: false },
    async collect() {
      const [securityCollection, performanceCollection] = await Promise.all([security?.collect(), performance?.collect()]);
      return {
        signals: [...(securityCollection?.signals ?? []), ...(performanceCollection?.signals ?? [])],
        headerCheckedRoutes: securityCollection?.headerCheckedRoutes,
        performanceSample: performanceCollection?.sample,
      };
    },
  };
}
