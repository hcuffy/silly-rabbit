import { computeDedupKey, type FindingDraft } from "@silly-rabbit/engine";
import type { Finding, ResearchInventory } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import type { Page } from "playwright";
import { generateMarker, injectMarker, selectFreeTextField } from "./marker.js";
import { rollback, type RollbackLocator, type RollbackOptions, type RollbackResult } from "./rollback.js";

const CLEANUP_NOT_POSSIBLE_REASON = "cleanup not possible: no free-text field to carry a unique test marker";

interface CleanableCheck {
  action: string;
  description: string;
  inputValues?: Record<string, string>;
}

export interface TestRecordCleanup {
  isMutating: boolean;
  locator: RollbackLocator | undefined;
  filledValues: Record<string, string>;
}

export function planTestRecordCleanup(check: CleanableCheck, research: ResearchInventory): TestRecordCleanup {
  const originalValues = check.inputValues ?? {};
  const isMutating = check.action === "submit";
  const markerField = isMutating ? selectFreeTextField(originalValues, research) : undefined;
  if (!markerField) {
    return { isMutating, locator: undefined, filledValues: originalValues };
  }
  const marker = generateMarker();
  return { isMutating, locator: { kind: "marker", marker }, filledValues: injectMarker(originalValues, markerField, marker) };
}

export interface CleanUpTestRecordInput {
  page: Page;
  cleanup: TestRecordCleanup;
  runId: string;
  screenId: string;
  featureId: string;
  check: CleanableCheck;
  onBeforeRollbackDelete?: RollbackOptions["onBeforeRollbackDelete"];
}

export interface CleanUpTestRecordResult {
  rollbackResult: RollbackResult | undefined;
  finding?: Finding;
}

function buildRollbackFailureFinding(input: CleanUpTestRecordInput, reason: string): Finding {
  const { cleanup, check, screenId } = input;
  const rollbackTarget = cleanup.locator ? `marker: ${cleanup.locator.marker}` : `inputValues: ${JSON.stringify(check.inputValues ?? {})}`;
  const maskedSignature = `rollback-failed:${reason}:${check.description}`;
  const draft: FindingDraft = { screenId, type: "OTHER", evidence: {}, maskedSignature };
  const now = new Date();
  return {
    id: randomUUID(),
    runId: input.runId,
    screenId,
    featureId: input.featureId,
    type: "OTHER",
    verdict: "NEEDS_HUMAN",
    severity: "WARNING",
    reasoning: `Rollback failed (${reason}) for check "${check.description}". ${rollbackTarget}. Manual cleanup required.`,
    confidence: 1,
    evidence: {},
    dedupKey: computeDedupKey(draft),
    status: "NEW",
    createdAt: now,
    updatedAt: now,
  };
}

export async function cleanUpTestRecord(input: CleanUpTestRecordInput): Promise<CleanUpTestRecordResult> {
  const { page, cleanup, onBeforeRollbackDelete } = input;
  let rollbackResult: RollbackResult | undefined;
  if (cleanup.locator) {
    rollbackResult = await rollback(page, cleanup.locator, { onBeforeRollbackDelete });
  } else if (cleanup.isMutating) {
    rollbackResult = { status: "FAILED", reason: CLEANUP_NOT_POSSIBLE_REASON };
  }
  if (rollbackResult?.status !== "FAILED") {
    return { rollbackResult };
  }
  return { rollbackResult, finding: buildRollbackFailureFinding(input, rollbackResult.reason) };
}
