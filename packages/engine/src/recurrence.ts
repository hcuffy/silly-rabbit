import { findingRunIds, type Finding } from "@silly-rabbit/shared";
import { LONG_HEX, UUID } from "./mask.js";

export interface Sighting {
  runId: string;
  seenAt: Date;
  evidence: Finding["evidence"];
  audit?: Finding["audit"];
  severity?: Finding["severity"];
  isPartialRender?: boolean;
}

export function addOccurrence(finding: Finding, runId: string): Finding {
  const runIds = findingRunIds(finding);
  return { ...finding, runIds: runIds.includes(runId) ? runIds : [...runIds, runId] };
}

interface ElementKey {
  shape: string;
  identity: string | undefined;
}

function toElementKey(element: string): ElementKey {
  const [, described = element, identity] = /^(.*) @([0-9a-f]{8})$/.exec(element) ?? [];
  return { shape: described.replace(UUID, "#").replace(LONG_HEX, "#").replace(/\d+/g, "#"), identity };
}

function isSameElement(known: ElementKey, current: ElementKey): boolean {
  const isIdentityComparable = known.identity !== undefined && current.identity !== undefined;
  return known.shape === current.shape && (!isIdentityComparable || known.identity === current.identity);
}

function unknownElements(known: readonly string[], current: readonly string[]): string[] {
  const unmatched = known.map(toElementKey);
  return current.filter((element) => {
    const key = toElementKey(element);
    const match = unmatched.findIndex((candidate) => isSameElement(candidate, key));
    if (match === -1) {
      return true;
    }
    unmatched.splice(match, 1);
    return false;
  });
}

function hasNewViolations(previous: Finding["audit"], current: Finding["audit"]): boolean {
  if (!previous || !current?.elements) {
    return false;
  }
  if (!previous.elements) {
    return current.elements.length > Number.parseInt(previous.summary, 10);
  }
  return unknownElements(previous.elements, current.elements).length > 0;
}

function auditAfterSighting(previous: Finding["audit"], sighting: Sighting): Finding["audit"] {
  const { audit, isPartialRender } = sighting;
  if (!isPartialRender || !audit) {
    return audit;
  }
  if (!hasNewViolations(previous, audit)) {
    return previous;
  }
  const known = previous?.elements ?? [];
  return { ...audit, elements: [...known, ...unknownElements(known, audit.elements ?? [])] };
}

function reopenWithNewViolations(finding: Finding, seenAt: Date): Finding {
  return { ...finding, humanVerdict: undefined, status: "NEW", verdict: "REGRESSION", updatedAt: seenAt };
}

export function recurFinding(existing: Finding, sighting: Sighting): Finding {
  const { runId, seenAt, evidence, audit, severity } = sighting;
  const seen = addOccurrence(existing, runId);
  const isAccessibility = existing.type === "ACCESSIBILITY";
  const isGrown = isAccessibility && hasNewViolations(existing.audit, audit);
  if (existing.status === "DISMISSED" && !isGrown) {
    return seen;
  }
  const nextAudit = isAccessibility ? auditAfterSighting(existing.audit, sighting) : undefined;
  const audited = nextAudit ? { ...seen, audit: nextAudit } : seen;
  const refreshed = isAccessibility && severity ? { ...audited, severity } : audited;
  if (existing.status === "RESOLVED") {
    return { ...refreshed, status: "NEW", verdict: "REGRESSION", evidence, updatedAt: seenAt };
  }
  const isRegressionFromThisRun = existing.status === "NEW" && existing.verdict === "REGRESSION" && findingRunIds(existing).includes(runId);
  if (isRegressionFromThisRun) {
    return existing;
  }
  if (isGrown) {
    return reopenWithNewViolations(refreshed, seenAt);
  }
  return { ...refreshed, status: "RECURRING", verdict: "KNOWN", updatedAt: seenAt };
}
