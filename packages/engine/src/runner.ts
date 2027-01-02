import { randomUUID } from "node:crypto";
import type { Baseline, Finding, JudgeEvidence } from "@silly-rabbit/shared";
import { evaluateBaseline } from "./baselineComparison.js";
import { findPageBaseline } from "./baselineStates.js";
import { readIgnoredTextPatterns } from "./ignoredText.js";
import { buildRenderStallDraft, findStalledScreenIds, isFullyRendered, isLearnableAsBaseline } from "./baselineReadiness.js";
import { BudgetTracker } from "./budget.js";
import { createBudgetedClientFactory } from "./budgetedClient.js";
import { resolveStaleAuditFindings } from "./audit/auditResolution.js";
import { readHeaderCoverage, withAffectedRoutes } from "./audit/headerRoutes.js";
import { recurFinding } from "./recurrence.js";
import { resolveStaleScreenFindings } from "./screenResolution.js";
import { originOf } from "./audit/urlRedaction.js";
import { isAuditFindingType } from "./dedup.js";
import { matchExistingFinding } from "./findingMatch.js";
import { deriveFingerprint } from "./fingerprint.js";
import { runJudge, type JudgeOutcome, type JudgeRunOptions } from "./judge.js";
import { memoizeJudgeVideoSource, mergeJudgeEvidence } from "./judgeMedia.js";
import { summarizePerformance } from "./audit/performanceRules.js";
import { runOracle } from "./oracle.js";
import { deriveScreenId } from "./screenId.js";
import type { EngineLoopInput, EngineLoopOutput, FindingDraft } from "./types.js";

interface BuildFindingContext {
  charter: string;
  judge: JudgeRunOptions;
  budget: BudgetTracker;
  endStateScreenshotBase64?: string;
  evidenceCollector: JudgeEvidence[];
}

export function buildAcceptedBaseline(finding: Finding, acceptedAt: Date): Baseline | undefined {
  const { ariaSnapshot, structureSnapshot, fingerprint, entityKey, pageId } = finding.evidence;
  if (finding.type !== "STATE_DIVERGENCE" || ariaSnapshot === undefined) {
    return undefined;
  }
  return {
    screenId: finding.screenId,
    ...(pageId === undefined ? {} : { pageId }),
    fingerprint: fingerprint ?? deriveFingerprint(structureSnapshot ?? ariaSnapshot).fingerprint,
    ariaSnapshotMasked: structureSnapshot ?? ariaSnapshot,
    ...(structureSnapshot === undefined ? {} : { textSnapshot: ariaSnapshot }),
    ...(entityKey === undefined ? {} : { entityKey }),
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
      baselineAriaSnapshotMasked: draft.evidence.ariaSnapshotBefore ?? "",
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
  const ignoredTextPatterns = input.ignoredTextPatterns ?? readIgnoredTextPatterns(process.env);
  const baselineByScreen = new Map(input.existingBaselines.map((b) => [b.screenId, b]));
  const findingByDedupKey = new Map(input.existingFindings.map((f) => [f.dedupKey, f]));
  const budget = BudgetTracker.fromCaps({ maxLlmCalls: input.maxLlmCalls, maxUsdPerRun: input.maxUsdPerRun });
  const budgetedJudge: JudgeRunOptions = {
    ...input.judge,
    clientFactory: createBudgetedClientFactory(input.judge.clientFactory, budget, input.judge.modelPricing),
    video: memoizeJudgeVideoSource(input.judge.video),
  };

  const isSmokeRun = input.mode === "smoke";
  const updatedByScreen = new Map<string, Baseline>();
  const findings: Finding[] = [];
  const judgeEvidences: JudgeEvidence[] = [];
  const dedupKeysByScreen = new Map<string, Set<string>>();
  const seenAuditDedupKeys = new Set<string>();
  const passedScreenIds = new Set<string>();
  const comparedScreenIds = new Set<string>();
  const headerCoverage = readHeaderCoverage(input.observations);

  const screens = input.observations.map((observation) => ({ observation, ...deriveScreenId(observation) }));
  const stalledScreenIds = findStalledScreenIds(screens);

  for (const { observation, screenId, pageId, entityKey } of screens) {
    const current = { ...deriveFingerprint(observation.ariaSnapshot), entityKey };

    const drafts: FindingDraft[] = runOracle(observation, screenId);

    const existingBaseline = baselineByScreen.get(screenId);
    const isComparable = !isSmokeRun && !observation.loadFailed;
    const pageBaseline = findPageBaseline(baselineByScreen.values(), pageId, input.runId);
    const isRendered = isFullyRendered(observation);
    if (isRendered && !observation.loadFailed) {
      passedScreenIds.add(screenId);
      if (!isSmokeRun && existingBaseline && existingBaseline.runId !== input.runId) {
        comparedScreenIds.add(screenId);
      }
    }
    if (isComparable && isRendered) {
      const { draft, updatedBaseline } = evaluateBaseline({
        existing: existingBaseline,
        pageBaseline,
        screenId,
        pageId,
        current,
        runId: input.runId,
        now,
        isLearnable: isLearnableAsBaseline(observation),
        ignoredTextPatterns,
      });
      if (draft) {
        drafts.push(draft);
      }
      if (updatedBaseline) {
        updatedByScreen.set(screenId, updatedBaseline);
        baselineByScreen.set(screenId, updatedBaseline);
      }
    }

    if (isComparable && (existingBaseline ?? pageBaseline) && stalledScreenIds.has(screenId)) {
      drafts.push(buildRenderStallDraft(observation, screenId));
    }

    const context: BuildFindingContext = {
      charter: input.charter,
      judge: budgetedJudge,
      budget,
      endStateScreenshotBase64: observation.screenshotBuffer?.toString("base64"),
      evidenceCollector: judgeEvidences,
    };

    const thisScreenDedupKeys = dedupKeysByScreen.get(screenId) ?? new Set<string>();
    dedupKeysByScreen.set(screenId, thisScreenDedupKeys);
    for (const draft of drafts) {
      const { dedupKey, existing } = matchExistingFinding({ draft, findingByDedupKey, ignoredTextPatterns });
      if (isAuditFindingType(draft.type)) {
        if (seenAuditDedupKeys.has(dedupKey)) {
          continue;
        }
        seenAuditDedupKeys.add(dedupKey);
      } else {
        thisScreenDedupKeys.add(dedupKey);
      }

      const sighted = existing
        ? recurFinding(existing, {
            runId: input.runId,
            seenAt: now,
            evidence: draft.evidence,
            audit: draft.audit,
            severity: draft.severity,
            isPartialRender: !isRendered || observation.loadFailed,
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
    baselines: [...updatedByScreen.values()],
    flakyScreenIds: [...new Set(screens.filter(({ observation }) => observation.flaky).map(({ screenId }) => screenId))],
    findings,
    llmCallsUsed: budget.llmCallsUsed,
    costUsd: budget.costUsd,
    judgeEvidence: mergeJudgeEvidence(judgeEvidences),
    performanceSummary: summarizePerformance(input.observations.flatMap((observation) => observation.performanceSample ?? [])),
  };
}
