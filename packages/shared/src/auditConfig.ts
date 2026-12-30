import { readPositiveNumber } from "./environmentNumbers.js";

export interface AuditConfig {
  securityEnabled: boolean;
  performanceEnabled: boolean;
  accessibilityEnabled: boolean;
  slowRequestMs: number;
  maxAssetBytes: number;
  slowTtfbMs: number;
  poorLcpMs: number;
  poorCls: number;
}

export type AuditEnvironment = Readonly<Record<string, string | undefined>>;

export const DEFAULT_AUDIT_CONFIG: AuditConfig = {
  securityEnabled: true,
  performanceEnabled: true,
  accessibilityEnabled: true,
  slowRequestMs: 2000,
  maxAssetBytes: 1_048_576,
  slowTtfbMs: 800,
  poorLcpMs: 2500,
  poorCls: 0.1,
};

export const DISABLED_AUDIT_CONFIG: AuditConfig = {
  ...DEFAULT_AUDIT_CONFIG,
  securityEnabled: false,
  performanceEnabled: false,
  accessibilityEnabled: false,
};

function parseToggle(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  return !["false", "0", "off", "no"].includes(raw.trim().toLowerCase());
}

export function resolveAuditConfig(environment: AuditEnvironment): AuditConfig {
  return {
    securityEnabled: parseToggle(environment.AUDIT_SECURITY_ENABLED, DEFAULT_AUDIT_CONFIG.securityEnabled),
    performanceEnabled: parseToggle(environment.AUDIT_PERFORMANCE_ENABLED, DEFAULT_AUDIT_CONFIG.performanceEnabled),
    accessibilityEnabled: parseToggle(environment.AUDIT_ACCESSIBILITY_ENABLED, DEFAULT_AUDIT_CONFIG.accessibilityEnabled),
    slowRequestMs: readPositiveNumber(environment, "PERF_SLOW_REQUEST_MS", DEFAULT_AUDIT_CONFIG.slowRequestMs),
    maxAssetBytes: readPositiveNumber(environment, "PERF_MAX_ASSET_BYTES", DEFAULT_AUDIT_CONFIG.maxAssetBytes),
    slowTtfbMs: readPositiveNumber(environment, "PERF_SLOW_TTFB_MS", DEFAULT_AUDIT_CONFIG.slowTtfbMs),
    poorLcpMs: readPositiveNumber(environment, "PERF_POOR_LCP_MS", DEFAULT_AUDIT_CONFIG.poorLcpMs),
    poorCls: readPositiveNumber(environment, "PERF_POOR_CLS", DEFAULT_AUDIT_CONFIG.poorCls),
  };
}
