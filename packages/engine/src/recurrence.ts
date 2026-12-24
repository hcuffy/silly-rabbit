import { findingRunIds, type Finding } from "@silly-rabbit/shared";

export interface Sighting {
  runId: string;
  seenAt: Date;
  evidence: Finding["evidence"];
}

export function addOccurrence(finding: Finding, runId: string): Finding {
  const runIds = findingRunIds(finding);
  return { ...finding, runIds: runIds.includes(runId) ? runIds : [...runIds, runId] };
}

export function recurFinding(existing: Finding, sighting: Sighting): Finding {
  const { runId, seenAt, evidence } = sighting;
  const seen = addOccurrence(existing, runId);
  if (existing.status === "DISMISSED") {
    return seen;
  }
  if (existing.status === "RESOLVED") {
    return { ...seen, status: "NEW", verdict: "REGRESSION", evidence, updatedAt: seenAt };
  }
  const isRegressionFromThisRun = existing.status === "NEW" && existing.verdict === "REGRESSION" && findingRunIds(existing).includes(runId);
  if (isRegressionFromThisRun) {
    return existing;
  }
  return { ...seen, status: "RECURRING", verdict: "KNOWN", updatedAt: seenAt };
}
