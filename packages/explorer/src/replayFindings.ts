import { computeDedupKey, deriveScreenId, recurFinding } from "@silly-rabbit/engine";
import type { Finding, SessionRecordingStep } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import type { SessionReplayStepInput } from "./sessionReplayExecutor.js";

export function describeStepSelector(step: Pick<SessionRecordingStep, "selectorStrategy" | "role" | "accessibleName" | "cssSelector">): string {
  if (step.selectorStrategy === "role") {
    return `role=${step.role ?? "?"} name="${step.accessibleName ?? "?"}"`;
  }
  return `css=${step.cssSelector ?? "?"}`;
}

type GuardedStep = Pick<SessionRecordingStep, "action" | "selectorStrategy" | "role" | "accessibleName" | "cssSelector">;

export function describeUnguardable(step: GuardedStep): string {
  return (
    `${step.action} step has no accessible role/name to check against the destructive-action guard — ` +
    `refusing to ${step.action} blind (${describeStepSelector(step)})`
  );
}

export function buildStepFailureFinding(input: SessionReplayStepInput, reason: string): Finding {
  const { screenId } = deriveScreenId({ url: input.page.url(), ariaSnapshot: "" });
  const maskedSignature = `session-replay-step-failed:${describeStepSelector(input.step)}`;
  const dedupKey = computeDedupKey({ screenId, type: "BEHAVIOR_CHECK_FAILED", evidence: {}, maskedSignature });
  const now = new Date();

  return {
    id: randomUUID(),
    runId: input.runId,
    screenId,
    type: "BEHAVIOR_CHECK_FAILED",
    origin: "session-replay",
    verdict: "NEEDS_HUMAN",
    severity: "LOW",
    reasoning: `Recorded step (${input.step.action}) could not be replayed: ${reason}`,
    confidence: 0,
    evidence: {},
    dedupKey,
    status: "NEW",
    createdAt: now,
    updatedAt: now,
  };
}

export function reconcileReplayFinding(observed: Finding, existing: Finding | undefined): Finding {
  if (!existing) {
    return observed;
  }
  return recurFinding(existing, { runId: observed.runId, seenAt: observed.updatedAt, evidence: observed.evidence });
}
