import type { AuditSignal, PagePerformanceSample } from "@silly-rabbit/engine";
import type { AuditConfig } from "@silly-rabbit/shared";
import type { Page } from "playwright";
import { attachAccessibilityObserver } from "./accessibilityObserver.js";
import { attachPerformanceObserver, type PerformanceObserverHandle } from "./performanceObserver.js";
import { attachSecurityObserver, type SecurityObserver } from "./securityObserver.js";

export interface AuditCollection {
  signals: AuditSignal[];
  performanceSample?: PagePerformanceSample;
}

export interface AuditHandle {
  collect(): Promise<AuditCollection>;
  inspect?(): Promise<AuditSignal[]>;
}

export async function attachAudit(page: Page, config: AuditConfig): Promise<AuditHandle | undefined> {
  if (!config.securityEnabled && !config.performanceEnabled && !config.accessibilityEnabled) {
    return undefined;
  }
  const security: SecurityObserver | undefined = config.securityEnabled ? attachSecurityObserver(page) : undefined;
  const performance: PerformanceObserverHandle | undefined = config.performanceEnabled ? await attachPerformanceObserver(page, config) : undefined;

  const accessibility = config.accessibilityEnabled ? attachAccessibilityObserver(page) : undefined;

  return {
    inspect: async () => (await accessibility?.inspect()) ?? [],
    async collect() {
      const [securitySignals, performanceCollection] = await Promise.all([security?.collect() ?? [], performance?.collect()]);
      return {
        signals: [...securitySignals, ...(performanceCollection?.signals ?? [])],
        performanceSample: performanceCollection?.sample,
      };
    },
  };
}
