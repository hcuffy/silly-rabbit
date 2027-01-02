import { findingRunIds, type Finding } from "@silly-rabbit/shared";
import { LONG_HEX, UUID } from "./mask.js";

export interface Sighting {
  runId: string;
  seenAt: Date;
  evidence: Finding["evidence"];
  audit?: Finding["audit"];
  isPartialRender?: boolean;
}

export function addOccurrence(finding: Finding, runId: string): Finding {
  const runIds = findingRunIds(finding);
  return { ...finding, runIds: runIds.includes(runId) ? runIds : [...runIds, runId] };
}

export function toStableElement(element: string): string {
  return element.replace(UUID, "#").replace(LONG_HEX, "#").replace(/\d+/g, "#");
}

function countByStableElement(elements: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const element of elements) {
    const stableElement = toStableElement(element);
    counts.set(stableElement, (counts.get(stableElement) ?? 0) + 1);
  }
  return counts;
}

function hasNewViolations(previous: Finding["audit"], current: Finding["audit"]): boolean {
  if (!previous || !current?.elements) {
    return false;
  }
  if (!previous.elements) {
    return current.elements.length > Number.parseInt(previous.summary, 10);
  }
  const known = countByStableElement(previous.elements);
  return [...countByStableElement(current.elements)].some(([element, count]) => count > (known.get(element) ?? 0));
}

function unionElements(known: readonly string[], current: readonly string[]): string[] {
  const unmatched = countByStableElement(known);
  const added = current.filter((element) => {
    const stableElement = toStableElement(element);
    const remaining = unmatched.get(stableElement) ?? 0;
    unmatched.set(stableElement, remaining - 1);
    return remaining <= 0;
  });
  return [...known, ...added];
}

function auditAfterSighting(previous: Finding["audit"], sighting: Sighting): Finding["audit"] {
  const { audit, isPartialRender } = sighting;
  if (!isPartialRender || !audit) {
    return audit;
  }
  if (!hasNewViolations(previous, audit)) {
    return previous;
  }
  return { ...audit, elements: unionElements(previous?.elements ?? [], audit.elements ?? []) };
}

export function recurFinding(existing: Finding, sighting: Sighting): Finding {
  const { runId, seenAt, evidence, audit } = sighting;
  const seen = addOccurrence(existing, runId);
  if (existing.status === "DISMISSED") {
    return seen;
  }
  const nextAudit = existing.type === "ACCESSIBILITY" ? auditAfterSighting(existing.audit, sighting) : undefined;
  const refreshed = nextAudit ? { ...seen, audit: nextAudit } : seen;
  if (existing.status === "RESOLVED") {
    return { ...refreshed, status: "NEW", verdict: "REGRESSION", evidence, updatedAt: seenAt };
  }
  const isRegressionFromThisRun = existing.status === "NEW" && existing.verdict === "REGRESSION" && findingRunIds(existing).includes(runId);
  if (isRegressionFromThisRun) {
    return existing;
  }
  if (existing.type === "ACCESSIBILITY" && hasNewViolations(existing.audit, audit)) {
    return { ...refreshed, status: "NEW", verdict: "REGRESSION", updatedAt: seenAt };
  }
  return { ...refreshed, status: "RECURRING", verdict: existing.verdict ?? "KNOWN", updatedAt: seenAt };
}
