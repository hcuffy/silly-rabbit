import { attachAccessibilityAudit, attachCapture, captureObservation } from "@silly-rabbit/driver";
import { computeDedupKey, deriveScreenId, isFullyRendered, runOracle } from "@silly-rabbit/engine";
import type { Finding } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import type { Page } from "playwright";

interface AccessibilityCheckInput {
  page: Page;
  runId: string;
  featureId: string;
}

export interface AccessibilityCheckResult {
  findings: Finding[];
  isIncomplete: boolean;
}

export async function executeAccessibilityCheck({ page, runId, featureId }: AccessibilityCheckInput): Promise<AccessibilityCheckResult> {
  const observation = await captureObservation(page, attachCapture(page, attachAccessibilityAudit(page)));
  const { screenId } = deriveScreenId(observation);
  const now = new Date();
  const findings: Finding[] = runOracle(observation, screenId)
    .filter((draft) => draft.type === "ACCESSIBILITY")
    .map((draft) => ({
      id: randomUUID(),
      runId,
      screenId,
      featureId,
      type: draft.type,
      origin: "explorer",
      severity: draft.severity,
      audit: draft.audit,
      evidence: draft.evidence,
      dedupKey: computeDedupKey(draft),
      status: "NEW",
      createdAt: now,
      updatedAt: now,
    }));
  return { findings, isIncomplete: observation.isAccessibilityScanIncomplete === true || !isFullyRendered(observation) };
}
