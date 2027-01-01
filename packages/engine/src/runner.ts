import { randomUUID } from "node:crypto";
import type { Baseline, Finding, JudgeEvidence } from "@silly-rabbit/shared";
import { isApprovedState, learnBaselineState, selectComparisonState } from "./baselineStates.js";
import { BudgetTracker } from "./budget.js";
import { createBudgetedClientFactory } from "./budgetedClient.js";
import { resolveStaleAuditFindings } from "./audit/auditResolution.js";
import { readHeaderCoverage, withAffectedRoutes } from "./audit/headerRoutes.js";
import { recurFinding } from "./recurrence.js";
import { resolveStaleScreenFindings } from "./screenResolution.js";
import { originOf } from "./audit/urlRedaction.js";
import { computeDedupKey, isAuditFindingType } from "./dedup.js";
import { deriveFingerprint } from "./fingerprint.js";
import { runJudge, type JudgeOutcome, type JudgeRunOptions } from "./judge.js";
import { memoizeJudgeVideoSource, mergeJudgeEvidence } from "./judgeMedia.js";
import { summarizePerformance } from "./audit/performanceRules.js";
import { runOracle } from "./oracle.js";
import { deriveScreenId } from "./screenId.js";
import type { EngineLoopInput, EngineLoopOutput, FindingDraft } from "./types.js";

interface BuildFindingContext {
  charter: string;
  baselineAriaSnapshotMasked: string;
  judge: JudgeRunOptions;
  budget: BudgetTracker;
  endStateScreenshotBase64?: string;
  evidenceCollector: JudgeEvidence[];
}

export function buildAcceptedBaseline(finding: Finding, acceptedAt: Date): Baseline | undefined {
  const { ariaSnapshot, fingerprint } = finding.evidence;
  if (finding.type !== "STATE_DIVERGENCE" || ariaSnapshot === undefined) {
    return undefined;
  }
  return {
    screenId: finding.screenId,
    fingerprint: fingerprint ?? deriveFingerprint(ariaSnapshot).fingerprint,
    ariaSnapshotMasked: ariaSnapshot,
    capturedAt: acceptedAt,
    runId: finding.runId,
  };
}

async function judgeDivergence(draft: FindingDraft, context: BuildFindingContext): Promise<JudgeOutcome> {
  if (context.budget.exhausted()) {
    return {
      verdict: "NEEDS_HUMAN",
      severity: "MEDIUM",
      reasoning: "LLM budget cap reached for this run; not judged.",
      confidence: 0,
      llmCallsUsed: 0,
      costUsd: 0,
      escalatedToOpus: false,
    };
  }

  const outcome = await runJudge(
    {
      charter: context.charter,
      screenId: draft.screenId,
      baselineAriaSnapshotMasked: context.baselineAriaSnapshotMasked,
      currentAriaSnapshotMasked: draft.evidence.ariaSnapshot ?? "",
      endStateScreenshotBase64: context.endStateScreenshotBase64,
    },
    context.judge,
  );
  if (outcome.evidence) {
    context.evidenceCollector.push(outcome.evidence);
  }
  return outcome;
}

interface BuildFindingInput {
  draft: FindingDraft;
  dedupKey: string;
  runId: string;
  now: Date;
  context: BuildFindingContext;
}

async function buildFinding({ draft, dedupKey, runId, now, context }: BuildFindingInput): Promise<Finding> {
  const isDivergence = draft.type === "STATE_DIVERGENCE";
  const judged = isDivergence ? await judgeDivergence(draft, context) : undefined;

  return {
    id: randomUUID(),
    runId,
    screenId: draft.screenId,
    type: draft.type,
    verdict: judged?.verdict,
    severity: judged?.severity ?? draft.severity,
    reasoning: judged?.reasoning,
    confidence: judged?.confidence,
    ...(judged?.infraError ? { explanation: judged.reasoning } : {}),
    escalatedToOpus: judged?.escalatedToOpus,
    evidence: draft.evidence,
    ...(draft.audit ? { audit: draft.audit } : {}),
    beforeScreenshotPath: draft.beforeScreenshotPath,
    dedupKey,
    status: "NEW",
    createdAt: now,
    updatedAt: now,
  };
}

export async function runEngineLoop(input: EngineLoopInput): Promise<EngineLoopOutput> {
  const now = new Date();
  const baselineByScreen = new Map(input.existingBaselines.map((b) => [b.screenId, b]));
  const findingByDedupKey = new Map(input.existingFindings.map((f) => [f.dedupKey, f]));
  const budget = BudgetTracker.fromCaps({ maxLlmCalls: input.maxLlmCalls, maxUsdPerRun: input.maxUsdPerRun });
  const budgetedJudge: JudgeRunOptions = {
    ...input.judge,
    clientFactory: createBudgetedClientFactory(input.judge.clientFactory, budget, input.judge.modelPricing),
    video: memoizeJudgeVideoSource(input.judge.video),
  };

  const isSmokeRun = input.mode === "smoke";
  const learnedByScreen = new Map<string, Baseline>();
  const findings: Finding[] = [];
  const judgeEvidences: JudgeEvidence[] = [];
  const dedupKeysByScreen = new Map<string, Set<string>>();
  const seenAuditDedupKeys = new Set<string>();
  const passedScreenIds = new Set<string>();
  const comparedScreenIds = new Set<string>();
  const headerCoverage = readHeaderCoverage(input.observations);

  for (const observation of input.observations) {
    const { screenId } = deriveScreenId(observation);
    const { ariaSnapshotMasked, fingerprint } = deriveFingerprint(observation.ariaSnapshot);

    const drafts: FindingDraft[] = runOracle(observation, screenId);

    const existingBaseline = baselineByScreen.get(screenId);
    const isComparable = !isSmokeRun && !observation.loadFailed;
    const isFullyRendered = !observation.isBlank && !observation.renderPending;
    if (isFullyRendered && !observation.loadFailed) {
      passedScreenIds.add(screenId);
      if (!isSmokeRun && existingBaseline && existingBaseline.runId !== input.runId) {
        comparedScreenIds.add(screenId);
      }
    }
    const learned =
      isComparable && isFullyRendered
        ? learnBaselineState({
            existing: existingBaseline,
            screenId,
            current: { ariaSnapshotMasked, fingerprint },
            runId: input.runId,
            now,
          })
        : undefined;
    if (learned) {
      learnedByScreen.set(screenId, learned);
      baselineByScreen.set(screenId, learned);
    }
    const isFromEarlierRun = existingBaseline !== undefined && existingBaseline.runId !== input.runId;
    const comparison = isFromEarlierRun ? selectComparisonState(existingBaseline, ariaSnapshotMasked) : undefined;
    if (isComparable && comparison && !isApprovedState(existingBaseline!, fingerprint)) {
      drafts.push({
        screenId,
        type: "STATE_DIVERGENCE",
        evidence: { ariaSnapshot: ariaSnapshotMasked, ariaSnapshotBefore: comparison.ariaSnapshotMasked, fingerprint },
        maskedSignature: fingerprint,
        beforeScreenshotPath: comparison.baselineScreenshotPath,
      });
    }

    const context: BuildFindingContext = {
      charter: input.charter,
      baselineAriaSnapshotMasked: comparison?.ariaSnapshotMasked ?? "",
      judge: budgetedJudge,
      budget,
      endStateScreenshotBase64: observation.screenshotBuffer?.toString("base64"),
      evidenceCollector: judgeEvidences,
    };

    const thisScreenDedupKeys = dedupKeysByScreen.get(screenId) ?? new Set<string>();
    dedupKeysByScreen.set(screenId, thisScreenDedupKeys);
    for (const draft of drafts) {
      const dedupKey = computeDedupKey(draft);
      if (isAuditFindingType(draft.type)) {
        if (seenAuditDedupKeys.has(dedupKey)) {
          continue;
        }
        seenAuditDedupKeys.add(dedupKey);
      } else {
        thisScreenDedupKeys.add(dedupKey);
      }

      const existing = findingByDedupKey.get(dedupKey);
      const sighted = existing
        ? recurFinding(existing, {
            runId: input.runId,
            seenAt: now,
            evidence: draft.evidence,
            audit: draft.audit,
            isPartialRender: !isFullyRendered || observation.loadFailed,
          })
        : await buildFinding({ draft, dedupKey, runId: input.runId, now, context });
      findings.push(withAffectedRoutes(sighted, headerCoverage, existing));
    }
  }

  findings.push(
    ...resolveStaleScreenFindings({
      existingFindings: input.existingFindings,
      dedupKeysByScreen,
      passedScreenIds,
      comparedScreenIds,
      runId: input.runId,
      now,
    }),
  );

  findings.push(
    ...resolveStaleAuditFindings({
      existingFindings: input.existingFindings,
      seenDedupKeys: seenAuditDedupKeys,
      visitedOrigins: new Set(input.observations.filter((observation) => !observation.loadFailed).map((observation) => originOf(observation.url))),
      visitedScreenIds: passedScreenIds,
      headerCheckedRoutes: headerCoverage.checkedRoutes,
      audit: input.audit,
      runId: input.runId,
      now,
    }),
  );

  return {
    baselines: [...learnedByScreen.values()],
    findings,
    llmCallsUsed: budget.llmCallsUsed,
    costUsd: budget.costUsd,
    judgeEvidence: mergeJudgeEvidence(judgeEvidences),
    performanceSummary: summarizePerformance(input.observations.flatMap((observation) => observation.performanceSample ?? [])),
  };
}
