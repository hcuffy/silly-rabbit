import { computeDedupKey, deriveScreenId, mergeAuditSightings, recurFinding, type Sighting } from "@silly-rabbit/engine";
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

function buildReplayFinding(input: SessionReplayStepInput, maskedSignature: string, reasoning: string): Finding {
  const { screenId } = deriveScreenId({ url: input.page.url(), ariaSnapshot: "" });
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
    reasoning,
    confidence: 0,
    evidence: {},
    dedupKey,
    status: "NEW",
    createdAt: now,
    updatedAt: now,
  };
}

export function buildStepFailureFinding(input: SessionReplayStepInput, reason: string): Finding {
  const signature = `session-replay-step-failed:${describeStepSelector(input.step)}`;
  return buildReplayFinding(input, signature, `Recorded step (${input.step.action}) could not be replayed: ${reason}`);
}

export function buildOutcomeMismatchFinding(input: SessionReplayStepInput, mismatches: string[]): Finding {
  const signature = `session-replay-outcome-mismatch:${describeStepSelector(input.step)}:${mismatches.join("; ")}`;
  const reasoning = `Recorded outcome of step (${input.step.action}) was not observed: ${mismatches.join("; ")}`;
  return { ...buildReplayFinding(input, signature, reasoning), severity: "MEDIUM", confidence: 1 };
}

export function reconcileReplayFinding(observed: Finding, existing: Finding | undefined): Finding {
  if (!existing) {
    return observed;
  }
  return recurFinding(existing, { runId: observed.runId, seenAt: observed.updatedAt, evidence: observed.evidence });
}

export interface RunSighting {
  prior: Finding | undefined;
  audit: Finding["audit"];
  isPartialRender: boolean;
}

interface AuditSightingInput {
  runSightings: Map<string, RunSighting>;
  dedupKey: string;
  existing: Finding | undefined;
  sighting: Sighting;
}

export function recurAuditSighting({ runSightings, dedupKey, existing, sighting }: AuditSightingInput): Finding | undefined {
  const earlier = runSightings.get(dedupKey);
  const audit = mergeAuditSightings(earlier?.audit, sighting.audit);
  const isPartialRender = earlier?.isPartialRender === true || sighting.isPartialRender === true;
  const prior = earlier ? earlier.prior : existing;
  runSightings.set(dedupKey, { prior, audit, isPartialRender });
  if (prior) {
    return recurFinding(prior, { ...sighting, audit, isPartialRender });
  }
  return existing ? { ...existing, audit, updatedAt: sighting.seenAt } : undefined;
}
