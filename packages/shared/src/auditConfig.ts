export interface AuditConfig {
  securityEnabled: boolean;
  performanceEnabled: boolean;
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
  slowRequestMs: 2000,
  maxAssetBytes: 1_048_576,
  slowTtfbMs: 800,
  poorLcpMs: 2500,
  poorCls: 0.1,
};

export const DISABLED_AUDIT_CONFIG: AuditConfig = { ...DEFAULT_AUDIT_CONFIG, securityEnabled: false, performanceEnabled: false };

function parseToggle(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  return !["false", "0", "off", "no"].includes(raw.trim().toLowerCase());
}

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function resolveAuditConfig(environment: AuditEnvironment): AuditConfig {
  return {
    securityEnabled: parseToggle(environment.AUDIT_SECURITY_ENABLED, DEFAULT_AUDIT_CONFIG.securityEnabled),
    performanceEnabled: parseToggle(environment.AUDIT_PERFORMANCE_ENABLED, DEFAULT_AUDIT_CONFIG.performanceEnabled),
    slowRequestMs: parsePositiveNumber(environment.PERF_SLOW_REQUEST_MS, DEFAULT_AUDIT_CONFIG.slowRequestMs),
    maxAssetBytes: parsePositiveNumber(environment.PERF_MAX_ASSET_BYTES, DEFAULT_AUDIT_CONFIG.maxAssetBytes),
    slowTtfbMs: parsePositiveNumber(environment.PERF_SLOW_TTFB_MS, DEFAULT_AUDIT_CONFIG.slowTtfbMs),
    poorLcpMs: parsePositiveNumber(environment.PERF_POOR_LCP_MS, DEFAULT_AUDIT_CONFIG.poorLcpMs),
    poorCls: parsePositiveNumber(environment.PERF_POOR_CLS, DEFAULT_AUDIT_CONFIG.poorCls),
  };
}
