import { installNavigationGuard, type ActionDescriptor } from "@silly-rabbit/driver";
import { recurFinding, type AnthropicLike } from "@silly-rabbit/engine";
import {
  buildCheckExecutionErrorResult,
  buildRunContext,
  buildTestPlan,
  createPageReset,
  executeAccessibilityCheck,
  executeBoundaryCheck,
  executeHappyPathCheck,
  refreshLearningConfirmations,
  researchSection,
} from "@silly-rabbit/explorer";
import { resolveAuditConfig, TestRunSchema, type CheckOutcome, type Finding, type TestRun } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "playwright";
import type { FindingRepo } from "./repos/findingRepo.js";
import type { LearningRepo } from "./repos/learningRepo.js";
import { buildNavigationAllowedCheck } from "./safety.js";
import { enforceScreenshotStorageCap } from "./screenshotRetention.js";
import type { TestRunRepo } from "./repos/testRunRepo.js";

export interface ExplorerOrchestratorDeps {
  testRunRepo: TestRunRepo;
  learningRepo: LearningRepo;
  findingRepo: FindingRepo;
  judgeClientFactory: () => AnthropicLike;
  allowedDomains: string[];
  productionUrlPatterns: RegExp[];
  screenshotDirectory: string;
  screenshotStorageCapBytes: number;
  testPlanModel?: string;
  isCancelled?: () => boolean;
  maxHypotheses?: number;
  outcomeJudgeModel?: string;
  onBeforeNavigate?: (url: string) => Promise<void> | void;
  onBeforeAction?: (action: ActionDescriptor) => Promise<void> | void;
  onBeforeRollbackDelete?: (action: ActionDescriptor, verifiedMarkerMatch: boolean) => Promise<void> | void;
  readVideoOffsetMs?: () => number | undefined;
  relocateSection?: () => Promise<void>;
}

export interface RunExplorerTestRunInput {
  page: Page;
  featureId: string;
  runId: string;
  runStartedAt: Date;
}

export async function runExplorerTestRun(input: RunExplorerTestRunInput, deps: ExplorerOrchestratorDeps): Promise<TestRun> {
  const { page, featureId, runId } = input;
  const startedAt = new Date();

  await installNavigationGuard(page, {
    isNavigationAllowed: buildNavigationAllowedCheck(deps.allowedDomains, deps.productionUrlPatterns),
  });

  const resetPage = createPageReset(page, deps);
  const research = await researchSection(page, featureId);
  const { activeLearnings } = await buildRunContext(featureId, deps.learningRepo);
  const testPlan = await buildTestPlan(research, activeLearnings, {
    clientFactory: deps.judgeClientFactory,
    model: deps.testPlanModel,
    maxHypotheses: deps.maxHypotheses,
  });

  if (testPlan.length === 0) {
    throw new Error("test planning produced zero checks for this section, so nothing was tested");
  }

  const testRunId = randomUUID();
  await deps.testRunRepo.create(
    TestRunSchema.parse({
      id: testRunId,
      featureId,
      runId,
      research,
      testPlan,
      checkOutcomes: [],
      findingIds: [],
      startedAt,
      status: "RUNNING",
    }),
  );

  const checkOutcomes: CheckOutcome[] = [];
  const findings: Finding[] = [];
  let isAccessibilityScanIncomplete = false;

  const persistFinding = async (finding: Finding): Promise<void> => {
    const persisted = await deps.findingRepo.upsert(finding);
    if (!findings.some((known) => known.id === persisted.id)) {
      findings.push(persisted);
    }
  };
  const isCancelled = (): boolean => deps.isCancelled?.() === true;

  let videoOffsetMs: number | undefined;
  const recordFinding = async (finding: Finding, screenshotBuffer?: Buffer, beforeScreenshotBuffer?: Buffer): Promise<void> => {
    const [existing] = await deps.findingRepo.findByDedupKeys([finding.dedupKey]);
    let findingToPersist = existing
      ? recurFinding(existing, {
          runId: finding.runId,
          seenAt: finding.updatedAt,
          evidence: finding.evidence,
          audit: finding.audit,
          severity: finding.type === "ACCESSIBILITY" ? finding.severity : undefined,
          isPartialRender: finding.type === "ACCESSIBILITY" && isAccessibilityScanIncomplete,
        })
      : finding;
    if (findingToPersist.status === "DISMISSED") {
      await persistFinding(findingToPersist);
      return;
    }

    if (videoOffsetMs !== undefined) {
      findingToPersist = { ...findingToPersist, videoRunId: runId, videoOffsetMs };
    }

    if (screenshotBuffer) {
      await mkdir(deps.screenshotDirectory, { recursive: true });
      const screenshotPath = join(deps.screenshotDirectory, `${findingToPersist.id}.png`);
      await writeFile(screenshotPath, screenshotBuffer);
      await enforceScreenshotStorageCap(deps.screenshotDirectory, deps.screenshotStorageCapBytes);
      findingToPersist = { ...findingToPersist, screenshotPath };
    }
    if (beforeScreenshotBuffer) {
      await mkdir(deps.screenshotDirectory, { recursive: true });
      const beforeScreenshotPath = join(deps.screenshotDirectory, `before-${findingToPersist.id}.png`);
      await writeFile(beforeScreenshotPath, beforeScreenshotBuffer);
      await enforceScreenshotStorageCap(deps.screenshotDirectory, deps.screenshotStorageCapBytes);
      findingToPersist = { ...findingToPersist, beforeScreenshotPath };
    }

    await persistFinding(findingToPersist);
  };

  const persistProgress = async (): Promise<void> => {
    await deps.testRunRepo.update(testRunId, {
      checkOutcomes: [...checkOutcomes],
      findingIds: findings.map((finding) => finding.id),
    });
  };

  if (resolveAuditConfig(process.env).accessibilityEnabled) {
    const scan = await executeAccessibilityCheck({ page, runId, featureId });
    isAccessibilityScanIncomplete = scan.isIncomplete;
    if (isAccessibilityScanIncomplete) {
      await deps.testRunRepo.update(testRunId, { isAccessibilityScanIncomplete });
    }
    for (const finding of scan.findings) {
      await recordFinding(finding);
    }
    await persistProgress();
  }

  for (const hypothesis of testPlan) {
    if (isCancelled()) {
      break;
    }
    videoOffsetMs = deps.readVideoOffsetMs?.();
    try {
      await resetPage();
      const happyResult = await executeHappyPathCheck({
        page,
        research,
        hypothesisId: hypothesis.id,
        check: hypothesis.happyPathCheck,
        runId,
        judge: { clientFactory: deps.judgeClientFactory, model: deps.outcomeJudgeModel },
        onBeforeNavigate: deps.onBeforeNavigate,
        onBeforeAction: deps.onBeforeAction,
        onBeforeRollbackDelete: deps.onBeforeRollbackDelete,
      });
      if (isCancelled()) {
        break;
      }
      checkOutcomes.push(happyResult.checkOutcome);
      if (happyResult.finding) {
        await recordFinding(happyResult.finding, happyResult.screenshotBuffer, happyResult.beforeScreenshotBuffer);
      }
      if (happyResult.cleanupFinding) {
        await recordFinding(happyResult.cleanupFinding);
      }
    } catch (error) {
      if (isCancelled()) {
        break;
      }
      const errorResult = buildCheckExecutionErrorResult({
        runId,
        hypothesisId: hypothesis.id,
        checkKind: "happy",
        check: hypothesis.happyPathCheck,
        research,
        error,
      });
      checkOutcomes.push(errorResult.checkOutcome);
      await recordFinding(errorResult.finding);
    }
    await persistProgress();
    if (isCancelled()) {
      break;
    }

    videoOffsetMs = deps.readVideoOffsetMs?.();
    try {
      await resetPage();
      const boundaryResult = await executeBoundaryCheck({
        page,
        research,
        hypothesisId: hypothesis.id,
        check: hypothesis.boundaryCheck,
        runId,
        judge: { clientFactory: deps.judgeClientFactory, model: deps.outcomeJudgeModel },
        onBeforeNavigate: deps.onBeforeNavigate,
        onBeforeAction: deps.onBeforeAction,
        onBeforeRollbackDelete: deps.onBeforeRollbackDelete,
      });
      if (isCancelled()) {
        break;
      }
      checkOutcomes.push(boundaryResult.checkOutcome);
      for (const [index, finding] of boundaryResult.findings.entries()) {
        const screenshotBuffer = index === 0 ? boundaryResult.checkFindingScreenshotBuffer : undefined;
        const beforeScreenshotBuffer = index === 0 ? boundaryResult.checkFindingBeforeScreenshotBuffer : undefined;
        await recordFinding(finding, screenshotBuffer, beforeScreenshotBuffer);
      }
    } catch (error) {
      if (isCancelled()) {
        break;
      }
      const errorResult = buildCheckExecutionErrorResult({
        runId,
        hypothesisId: hypothesis.id,
        checkKind: "boundary",
        check: hypothesis.boundaryCheck,
        category: hypothesis.boundaryCheck.category,
        research,
        error,
      });
      checkOutcomes.push(errorResult.checkOutcome);
      await recordFinding(errorResult.finding);
    }
    await persistProgress();
  }

  if (isCancelled()) {
    await deps.testRunRepo.cancel(testRunId);
  }
  await deps.testRunRepo.update(testRunId, {
    checkOutcomes,
    findingIds: findings.map((finding) => finding.id),
    status: "COMPLETED",
    finishedAt: new Date(),
  });

  const testRun = await deps.testRunRepo.get(testRunId);
  if (!testRun) {
    throw new Error(`testRun ${testRunId} vanished after being persisted — this should be unreachable`);
  }

  if (!isCancelled()) {
    await refreshLearningConfirmations(testRun, activeLearnings, deps.learningRepo);
  }

  return testRun;
}
