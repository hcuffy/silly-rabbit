import type { AuditConfig, Finding } from "@silly-rabbit/shared";
import { isAuditFindingType } from "../dedup.js";

export type AuditCategoryToggles = Pick<AuditConfig, "securityEnabled" | "performanceEnabled">;

export interface StaleAuditFindingsInput {
  existingFindings: readonly Finding[];
  seenDedupKeys: ReadonlySet<string>;
  visitedOrigins: ReadonlySet<string>;
  audit: AuditCategoryToggles | undefined;
  runId: string;
  now: Date;
}

function isCategoryEnabled(type: Finding["type"], audit: AuditCategoryToggles | undefined): boolean {
  if (type === "SECURITY") {
    return audit?.securityEnabled === true;
  }
  return type === "PERFORMANCE" && audit?.performanceEnabled === true;
}

export function resolveStaleAuditFindings(input: StaleAuditFindingsInput): Finding[] {
  const { existingFindings, seenDedupKeys, visitedOrigins, audit, runId, now } = input;
  return existingFindings
    .filter(
      (prior) =>
        isAuditFindingType(prior.type) &&
        (prior.status === "NEW" || prior.status === "RECURRING") &&
        prior.audit !== undefined &&
        visitedOrigins.has(prior.audit.origin) &&
        isCategoryEnabled(prior.type, audit) &&
        !seenDedupKeys.has(prior.dedupKey),
    )
    .map((prior) => ({ ...prior, status: "RESOLVED" as const, runId, updatedAt: now }));
}
