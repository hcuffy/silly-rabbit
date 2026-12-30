import { z } from "zod";
import type { AuditConfig } from "../auditConfig.js";

export const TEST_PILLARS = ["uiux", "security", "features", "performance"] as const;

export const TestPillarSchema = z.enum(TEST_PILLARS);
export const TestPillarsSchema = z
  .array(TestPillarSchema)
  .min(1, "Pick at least one pillar.")
  .transform((pillars) => TEST_PILLARS.filter((pillar) => pillars.includes(pillar)));

export type TestPillar = z.infer<typeof TestPillarSchema>;

export const DEFAULT_TEST_PILLARS: readonly TestPillar[] = TEST_PILLARS;

export const TEST_PILLAR_LABELS: Record<TestPillar, string> = {
  uiux: "UI/UX",
  security: "Security",
  features: "Features",
  performance: "Performance",
};

export function resolvePillarAudit(pillars: readonly TestPillar[], base: AuditConfig): AuditConfig {
  return {
    ...base,
    securityEnabled: base.securityEnabled && pillars.includes("security"),
    performanceEnabled: base.performanceEnabled && pillars.includes("performance"),
    accessibilityEnabled: base.accessibilityEnabled && pillars.includes("uiux"),
  };
}
