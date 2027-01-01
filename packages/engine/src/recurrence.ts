import { findingRunIds, type Finding } from "@silly-rabbit/shared";

export interface Sighting {
  runId: string;
  seenAt: Date;
  evidence: Finding["evidence"];
  audit?: Finding["audit"];
}

export function addOccurrence(finding: Finding, runId: string): Finding {
  const runIds = findingRunIds(finding);
  return { ...finding, runIds: runIds.includes(runId) ? runIds : [...runIds, runId] };
}

function countByStableElement(elements: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const element of elements) {
    const stableElement = element.replace(/\d+/g, "#");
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

export function recurFinding(existing: Finding, sighting: Sighting): Finding {
  const { runId, seenAt, evidence, audit } = sighting;
  const seen = addOccurrence(existing, runId);
  if (existing.status === "DISMISSED") {
    return seen;
  }
  const refreshed = existing.type === "ACCESSIBILITY" && audit ? { ...seen, audit } : seen;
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
  return { ...refreshed, status: "RECURRING", verdict: "KNOWN", updatedAt: seenAt };
}
