import {
  buildRenderStallDraft,
  computeDedupKey,
  deriveFingerprint,
  deriveScreenId,
  isFullyRendered,
  needsConfirmation,
  recurFinding,
  runJudge,
  runOracle,
  type FindingDraft,
  type JudgeRunOptions,
} from "@silly-rabbit/engine";
import { attachCapture, captureConfirmed, captureObservation, type ActionDescriptor, type CaptureHandle } from "@silly-rabbit/driver";
import { REDACTED_PASSWORD_VALUE, type Baseline, type Finding, type SessionRecordingStep } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "playwright";
import { resolveReplayLocator } from "./replayLocator.js";
import { settlePage } from "@silly-rabbit/driver";

export interface SessionReplayStepInput {
  page: Page;
  step: SessionRecordingStep;
  runId: string;
  charter: string;
  judge: JudgeRunOptions;
  targetTimeoutMs?: number;
  getBaseline: (screenId: string) => Promise<Baseline | undefined>;
  getExistingFinding: (dedupKey: string) => Promise<Finding | undefined>;
  onBeforeNavigate?: (url: string) => Promise<void> | void;
  onBeforeAction?: (action: ActionDescriptor) => Promise<void> | void;
}

export interface SessionReplayStepResult {
  status: "executed" | "drift" | "error" | "skipped";
  newBaseline?: Baseline;
  findings: Finding[];
}

function describeStepSelector(step: Pick<SessionRecordingStep, "selectorStrategy" | "role" | "accessibleName" | "cssSelector">): string {
  if (step.selectorStrategy === "role") {
    return `role=${step.role ?? "?"} name="${step.accessibleName ?? "?"}"`;
  }
  return `css=${step.cssSelector ?? "?"}`;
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

type GuardedStep = Pick<SessionRecordingStep, "action" | "selectorStrategy" | "role" | "accessibleName" | "cssSelector">;

async function applyElementAction(locator: Locator, input: SessionReplayStepInput): Promise<void> {
  const { step } = input;
  if (step.action === "click") {
    await locator.click();
  } else if (step.action === "check") {
    await locator.setChecked(step.value === "true");
  } else if (step.action === "select") {
    const values = step.values ?? [];
    for (const value of values) {
      await input.onBeforeAction?.({ role: "option", accessibleName: value });
    }
    await locator.selectOption(values);
  }
}

function describeUnguardable(step: GuardedStep): string {
  return (
    `${step.action} step has no accessible role/name to check against the destructive-action guard — ` +
    `refusing to ${step.action} blind (${describeStepSelector(step)})`
  );
}

async function performStepAction(input: SessionReplayStepInput): Promise<SessionReplayStepResult | undefined> {
  const { page, step } = input;

  if (step.action === "navigate") {
    if (!step.value) {
      return { status: "drift", findings: [buildStepFailureFinding(input, "recorded navigate step has no URL")] };
    }
    await input.onBeforeNavigate?.(step.value);
    await page.goto(step.value);
    return undefined;
  }

  if (step.action === "fill" && step.value === REDACTED_PASSWORD_VALUE) {
    return { status: "skipped", findings: [] };
  }

  const locator = await resolveReplayLocator(page, step, input.targetTimeoutMs);
  if (!locator) {
    return { status: "drift", findings: [buildStepFailureFinding(input, "recorded step has no usable selector information")] };
  }

  const count = await locator.count();
  if (count === 0) {
    return { status: "drift", findings: [buildStepFailureFinding(input, `selector no longer resolves (${describeStepSelector(step)})`)] };
  }
  if (count > 1) {
    return {
      status: "drift",
      findings: [buildStepFailureFinding(input, `selector resolves ambiguously, ${count} matches (${describeStepSelector(step)})`)],
    };
  }

  if (step.action === "fill") {
    if (step.value !== undefined) {
      await locator.fill(step.value);
    }
    return undefined;
  }
  if (step.selectorStrategy !== "role" || !step.role || !step.accessibleName) {
    return { status: "drift", findings: [buildStepFailureFinding(input, describeUnguardable(step))] };
  }
  await input.onBeforeAction?.({ role: step.role, accessibleName: step.accessibleName });
  await applyElementAction(locator, input);

  return undefined;
}

function memoizeByScreenId(read: SessionReplayStepInput["getBaseline"]): SessionReplayStepInput["getBaseline"] {
  const reads = new Map<string, ReturnType<SessionReplayStepInput["getBaseline"]>>();
  return (screenId) => {
    const pending = reads.get(screenId) ?? read(screenId);
    reads.set(screenId, pending);
    return pending;
  };
}

async function captureAndCompare(input: SessionReplayStepInput, handle: CaptureHandle): Promise<SessionReplayStepResult> {
  const { page, runId, charter, judge } = input;
  const readBaseline = memoizeByScreenId(input.getBaseline);
  const observation = await captureConfirmed({
    page,
    capture: () => captureObservation(page, handle),
    isSuspect: async (candidate) => needsConfirmation(candidate, await readBaseline(deriveScreenId(candidate).screenId)),
  });
  const { screenId } = deriveScreenId({ url: observation.url, ariaSnapshot: observation.ariaSnapshot, documentTitle: observation.documentTitle });
  const { ariaSnapshotMasked, fingerprint } = deriveFingerprint(observation.ariaSnapshot);

  const drafts: FindingDraft[] = runOracle(observation, screenId);
  const existingBaseline = await readBaseline(screenId);

  let newBaseline: Baseline | undefined;
  if (!isFullyRendered(observation)) {
    if (existingBaseline && observation.renderPending && !observation.isBlank) {
      drafts.push(buildRenderStallDraft(observation, screenId));
    }
  } else if (!existingBaseline) {
    newBaseline = { screenId, fingerprint, ariaSnapshotMasked, capturedAt: new Date(), runId };
  } else if (existingBaseline.fingerprint !== fingerprint) {
    drafts.push({
      screenId,
      type: "STATE_DIVERGENCE",
      evidence: { ariaSnapshot: ariaSnapshotMasked, ariaSnapshotBefore: existingBaseline.ariaSnapshotMasked, fingerprint },
      maskedSignature: fingerprint,
    });
  }

  const now = new Date();
  const findings: Finding[] = [];
  for (const draft of drafts) {
    const dedupKey = computeDedupKey(draft);
    const existing = await input.getExistingFinding(dedupKey);
    if (existing) {
      findings.push(recurFinding(existing, { runId, seenAt: now, evidence: draft.evidence }));
      continue;
    }

    const isDivergence = draft.type === "STATE_DIVERGENCE";
    const judged = isDivergence
      ? await runJudge(
          {
            charter,
            screenId,
            baselineAriaSnapshotMasked: existingBaseline?.ariaSnapshotMasked ?? "",
            currentAriaSnapshotMasked: draft.evidence.ariaSnapshot ?? "",
          },
          judge,
        )
      : undefined;

    findings.push({
      id: randomUUID(),
      runId,
      screenId,
      type: draft.type,
      origin: "session-replay",
      verdict: judged?.verdict,
      severity: judged?.severity ?? draft.severity,
      reasoning: judged?.reasoning,
      confidence: judged?.confidence,
      ...(judged?.infraError ? { explanation: judged.reasoning } : {}),
      escalatedToOpus: judged?.escalatedToOpus,
      evidence: draft.evidence,
      ...(draft.audit ? { audit: draft.audit } : {}),
      dedupKey,
      status: "NEW",
      createdAt: now,
      updatedAt: now,
    });
  }

  return { status: "executed", newBaseline, findings };
}

async function reconcileStepFailure(input: SessionReplayStepInput, result: SessionReplayStepResult): Promise<SessionReplayStepResult> {
  const findings = await Promise.all(
    result.findings.map(async (finding) => reconcileReplayFinding(finding, await input.getExistingFinding(finding.dedupKey))),
  );
  return { ...result, findings };
}

const captureByPage = new WeakMap<Page, CaptureHandle>();

function captureFor(page: Page): CaptureHandle {
  const existing = captureByPage.get(page);
  if (existing) {
    return existing;
  }
  const handle = attachCapture(page);
  captureByPage.set(page, handle);
  return handle;
}

export async function executeSessionReplayStep(input: SessionReplayStepInput): Promise<SessionReplayStepResult> {
  const handle = captureFor(input.page);
  handle.reset();

  try {
    const driftOrError = await performStepAction(input);
    if (driftOrError?.status === "skipped") {
      return driftOrError;
    }
    if (driftOrError) {
      return reconcileStepFailure(input, driftOrError);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return reconcileStepFailure(input, { status: "error", findings: [buildStepFailureFinding(input, `execution error: ${message}`)] });
  }

  await settlePage(input.page);
  return captureAndCompare(input, handle);
}
