import {
  buildRenderStallDraft,
  computeDedupKey,
  deriveFingerprint,
  deriveScreenId,
  evaluateBaseline,
  findPageBaseline,
  isFullyRendered,
  isLearnableAsBaseline,
  needsConfirmation,
  recurFinding,
  runJudge,
  runOracle,
  type FindingDraft,
  type JudgeRunOptions,
} from "@silly-rabbit/engine";
import { captureConfirmed, captureObservation, type ActionDescriptor, type CaptureHandle, settlePage } from "@silly-rabbit/driver";
import { type Baseline, type Finding, type SessionRecordingStep } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import type { Page } from "playwright";
import { captureFor } from "./replayCapture.js";
import { performStepAction } from "./replayActions.js";
import {
  buildOutcomeMismatchFinding,
  buildStepFailureFinding,
  recurAuditSighting,
  reconcileReplayFinding,
  type RunSighting,
} from "./replayFindings.js";
import { findOutcomeMismatches, REPLAY_OUTCOME_TIMEOUT_MS } from "./replayOutcome.js";
import { observeStepPage, resolveReplayPage, trackReplayPages } from "./replayPages.js";

export { buildStepFailureFinding, reconcileReplayFinding, type RunSighting };

export interface SessionReplayStepInput {
  page: Page;
  step: SessionRecordingStep;
  runId: string;
  charter: string;
  judge: JudgeRunOptions;
  targetTimeoutMs?: number;
  accessibilityEnabled?: boolean;
  runSightings?: Map<string, RunSighting>;
  getBaseline: (screenId: string) => Promise<Baseline | undefined>;
  getPageBaselines?: (pageId: string) => Promise<Baseline[]>;
  getExistingFinding: (dedupKey: string) => Promise<Finding | undefined>;
  loginIdentity?: string;
  onBeforeNavigate?: (url: string) => Promise<void> | void;
  onBeforeAction?: (action: ActionDescriptor) => Promise<void> | void;
}

export interface SessionReplayStepResult {
  status: "executed" | "drift" | "error" | "skipped";
  newBaseline?: Baseline;
  findings: Finding[];
}

const runsWithFailures = new WeakSet<Map<string, RunSighting>>();

function memoizeByScreenId(read: SessionReplayStepInput["getBaseline"]): SessionReplayStepInput["getBaseline"] {
  const reads = new Map<string, ReturnType<SessionReplayStepInput["getBaseline"]>>();
  return (screenId) => {
    const pending = reads.get(screenId) ?? read(screenId);
    reads.set(screenId, pending);
    return pending;
  };
}

async function readPageBaseline(input: SessionReplayStepInput, pageId: string): Promise<Baseline | undefined> {
  return findPageBaseline((await input.getPageBaselines?.(pageId)) ?? [], pageId, input.runId);
}

async function captureAndCompare(input: SessionReplayStepInput, handle: CaptureHandle): Promise<SessionReplayStepResult> {
  const { page, runId, charter, judge } = input;
  const readBaseline = memoizeByScreenId(input.getBaseline);
  const observation = await captureConfirmed({
    page,
    capture: () => captureObservation(page, handle),
    isSuspect: async (candidate) => {
      const { screenId, pageId } = deriveScreenId(candidate);
      const baseline = await readBaseline(screenId);
      const isLearning = baseline?.runId === runId && !candidate.renderPending;
      return !isLearning && needsConfirmation(candidate, baseline, await readPageBaseline(input, pageId));
    },
  });
  const { screenId, pageId, entityKey } = deriveScreenId(observation);
  const current = { ...deriveFingerprint(observation.ariaSnapshot), entityKey };

  const drafts: FindingDraft[] = runOracle(observation, screenId);
  const existingBaseline = await readBaseline(screenId);

  const pageBaseline = existingBaseline ? undefined : await readPageBaseline(input, pageId);

  let newBaseline: Baseline | undefined;
  if (!isFullyRendered(observation)) {
    if ((existingBaseline ?? pageBaseline) && observation.renderPending && !observation.isBlank) {
      drafts.push(buildRenderStallDraft(observation, screenId));
    }
  } else {
    const { draft, updatedBaseline } = evaluateBaseline({
      existing: existingBaseline,
      pageBaseline,
      screenId,
      pageId,
      current,
      runId,
      now: new Date(),
      isLearnable: isLearnableAsBaseline(observation),
    });
    newBaseline = updatedBaseline;
    if (draft) {
      drafts.push(draft);
    }
  }

  const mismatches = input.step.outcome
    ? await findOutcomeMismatches(page, input.step.outcome, input.targetTimeoutMs ?? REPLAY_OUTCOME_TIMEOUT_MS)
    : [];
  let hasFailed = mismatches.length > 0 || (input.runSightings !== undefined && runsWithFailures.has(input.runSightings));

  const now = new Date();
  const findings: Finding[] = [];
  const runSightings = input.runSightings ?? new Map<string, RunSighting>();
  for (const draft of drafts) {
    const dedupKey = computeDedupKey(draft);
    const existing = await input.getExistingFinding(dedupKey);
    const isErrorDraft = draft.type !== "ACCESSIBILITY" && draft.type !== "STATE_DIVERGENCE";
    hasFailed ||= isErrorDraft && existing?.status !== "DISMISSED";
    if (draft.type === "ACCESSIBILITY") {
      const isPartialRender = observation.isAccessibilityScanIncomplete || !isFullyRendered(observation);
      const { evidence, audit, severity } = draft;
      const sighting = { runId, seenAt: now, evidence, audit, severity, isPartialRender };
      const recurred = recurAuditSighting({ runSightings, dedupKey, existing, sighting });
      if (recurred) {
        findings.push(recurred);
        continue;
      }
    } else if (existing) {
      findings.push(recurFinding(existing, { runId, seenAt: now, evidence: draft.evidence }));
      continue;
    }

    const isDivergence = draft.type === "STATE_DIVERGENCE";
    const judged = isDivergence
      ? await runJudge(
          {
            charter,
            screenId,
            baselineAriaSnapshotMasked: draft.evidence.ariaSnapshotBefore ?? "",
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

  if (mismatches.length > 0) {
    const mismatch = buildOutcomeMismatchFinding(input, mismatches);
    findings.push(reconcileReplayFinding(mismatch, await input.getExistingFinding(mismatch.dedupKey)));
  }

  return { status: mismatches.length > 0 ? "drift" : "executed", newBaseline: hasFailed ? undefined : newBaseline, findings };
}

async function reconcileStepFailure(input: SessionReplayStepInput, result: SessionReplayStepResult): Promise<SessionReplayStepResult> {
  const findings = await Promise.all(
    result.findings.map(async (finding) => reconcileReplayFinding(finding, await input.getExistingFinding(finding.dedupKey))),
  );
  return { ...result, findings };
}

const targetedPages = new WeakSet<Page>();

export async function executeSessionReplayStep(input: SessionReplayStepInput): Promise<SessionReplayStepResult> {
  const result = await replayStep(input);
  if (input.runSightings && (result.status === "drift" || result.status === "error")) {
    runsWithFailures.add(input.runSightings);
  }
  return result;
}

async function replayStep(input: SessionReplayStepInput): Promise<SessionReplayStepResult> {
  const captureOptions = { accessibilityEnabled: input.accessibilityEnabled, identity: input.loginIdentity };
  const capture = (target: Page): CaptureHandle => captureFor(target, captureOptions);
  const pages = trackReplayPages(input.page, capture);
  const pageIndex = input.step.pageIndex ?? 0;
  const page = pageIndex === 0 ? input.page : await resolveReplayPage(pages, pageIndex);
  if (!page) {
    const finding = buildStepFailureFinding(input, `recorded popup window ${pageIndex} is not open`);
    return reconcileStepFailure(input, { status: "drift", findings: [finding] });
  }

  const pageInput = { ...input, page };
  const handle = capture(page);
  if (targetedPages.has(page)) {
    handle.reset();
  }
  targetedPages.add(page);

  try {
    if (pageIndex > 0) {
      await settlePage(page);
    }
    const driftOrError = await performStepAction(pageInput);
    if (driftOrError?.status === "skipped") {
      return driftOrError;
    }
    if (driftOrError) {
      return reconcileStepFailure(pageInput, driftOrError);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return reconcileStepFailure(pageInput, { status: "error", findings: [buildStepFailureFinding(pageInput, `execution error: ${message}`)] });
  }

  return observeStepPage({
    page,
    mainPage: input.page,
    observe: () => captureAndCompare(pageInput, handle),
    observeMain: () =>
      captureAndCompare(page === input.page ? input : { ...input, step: { ...input.step, outcome: undefined } }, capture(input.page)),
  });
}
