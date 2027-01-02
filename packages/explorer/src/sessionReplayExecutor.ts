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
import { REDACTED_PASSWORD_VALUE, type Baseline, type Finding, type SessionRecordingStep } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "playwright";
import { captureFor } from "./replayCapture.js";
import { guardReplayElement, pressRecordedKey } from "./replayKeyPress.js";
import { buildStepFailureFinding, describeStepSelector, recurAuditSighting, reconcileReplayFinding, type RunSighting } from "./replayFindings.js";
import { resolveReplayLocator } from "./replayLocator.js";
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
  } else if (step.action === "press") {
    await pressRecordedKey(locator, step.value, input.onBeforeAction);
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
    await input.onBeforeAction?.({ role: "navigation", accessibleName: "", targetUrl: step.value });
    await page.goto(step.value);
    return undefined;
  }

  if (step.action === "fill" && step.value === REDACTED_PASSWORD_VALUE) {
    return { status: "skipped", findings: [] };
  }

  if (step.action === "press" && step.value === "Escape") {
    await page.keyboard.press("Escape");
    return undefined;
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
  await guardReplayElement(locator, { role: step.role, accessibleName: step.accessibleName }, input.onBeforeAction);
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

  const now = new Date();
  const findings: Finding[] = [];
  const runSightings = input.runSightings ?? new Map<string, RunSighting>();
  for (const draft of drafts) {
    const dedupKey = computeDedupKey(draft);
    const existing = await input.getExistingFinding(dedupKey);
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

  return { status: "executed", newBaseline, findings };
}

async function reconcileStepFailure(input: SessionReplayStepInput, result: SessionReplayStepResult): Promise<SessionReplayStepResult> {
  const findings = await Promise.all(
    result.findings.map(async (finding) => reconcileReplayFinding(finding, await input.getExistingFinding(finding.dedupKey))),
  );
  return { ...result, findings };
}

const targetedPages = new WeakSet<Page>();

export async function executeSessionReplayStep(input: SessionReplayStepInput): Promise<SessionReplayStepResult> {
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
    observeMain: () => captureAndCompare(input, capture(input.page)),
  });
}
