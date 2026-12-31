import { describe, expect, it } from "vitest";
import { DEFAULT_AUDIT_CONFIG, resolveAuditConfig } from "../auditConfig.js";

describe("resolveAuditConfig", () => {
  it("enables every auditor with the documented thresholds when nothing is set", () => {
    expect(resolveAuditConfig({})).toEqual({
      securityEnabled: true,
      performanceEnabled: true,
      accessibilityEnabled: true,
      slowRequestMs: 2000,
      maxAssetBytes: 1_048_576,
      slowTtfbMs: 800,
      poorLcpMs: 2500,
      poorCls: 0.1,
    });
  });

  it("reads thresholds from the environment", () => {
    const config = resolveAuditConfig({
      PERF_SLOW_REQUEST_MS: "500",
      PERF_MAX_ASSET_BYTES: "2048",
      PERF_SLOW_TTFB_MS: "300",
      PERF_POOR_LCP_MS: "1800",
      PERF_POOR_CLS: "0.05",
    });
    expect(config).toMatchObject({ slowRequestMs: 500, maxAssetBytes: 2048, slowTtfbMs: 300, poorLcpMs: 1800, poorCls: 0.05 });
  });

  it("falls back to the default for blank values", () => {
    expect(resolveAuditConfig({ PERF_SLOW_REQUEST_MS: "" })).toMatchObject({ slowRequestMs: DEFAULT_AUDIT_CONFIG.slowRequestMs });
  });

  it.each(["abc", "-5", "0", "500MB", "Infinity"])("rejects the threshold %s naming the variable", (raw) => {
    expect(() => resolveAuditConfig({ PERF_MAX_ASSET_BYTES: raw })).toThrow(/PERF_MAX_ASSET_BYTES/);
  });

  it("lets each auditor be switched off independently", () => {
    expect(resolveAuditConfig({ AUDIT_SECURITY_ENABLED: "false" })).toMatchObject({ securityEnabled: false, performanceEnabled: true });
    expect(resolveAuditConfig({ AUDIT_PERFORMANCE_ENABLED: "0" })).toMatchObject({ securityEnabled: true, performanceEnabled: false });
    expect(resolveAuditConfig({ AUDIT_SECURITY_ENABLED: "true", AUDIT_PERFORMANCE_ENABLED: "TRUE" })).toMatchObject({
      securityEnabled: true,
      performanceEnabled: true,
    });
  });

  it("switches the accessibility checks off on their own", () => {
    expect(resolveAuditConfig({ AUDIT_ACCESSIBILITY_ENABLED: "off" })).toMatchObject({ securityEnabled: true, accessibilityEnabled: false });
  });
});
