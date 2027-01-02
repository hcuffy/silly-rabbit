import type { JudgeRunOptions } from "@silly-rabbit/engine";
import { installMockedReplayRoute, installNavigationGuard, settlePage, type ActionDescriptor } from "@silly-rabbit/driver";
import type { AnthropicLike } from "@silly-rabbit/engine";
import {
  buildStepFailureFinding,
  executeSessionReplayStep,
  reconcileReplayFinding,
  type RunSighting,
  type SessionReplayStepResult,
  type UsageTotals,
} from "@silly-rabbit/explorer";
import { resolveAuditConfig, type AuditConfig, type Finding, type SessionRecording } from "@silly-rabbit/shared";
import type { Page } from "playwright";
import type { BaselineRepo } from "./repos/baselineRepo.js";
import type { FindingRepo } from "./repos/findingRepo.js";
import type { SessionReplayRunRepo } from "./repos/sessionReplayRunRepo.js";
import { buildNavigationAllowedCheck } from "./safety.js";

export type SessionReplayMode = "live" | "mocked";

export interface SessionReplayOrchestratorDeps {
  baselineRepo: BaselineRepo;
  findingRepo: FindingRepo;
  sessionReplayRunRepo: SessionReplayRunRepo;
  judgeClientFactory: () => AnthropicLike;
  judgeOptions?: JudgeRunOptions;
  usageTotals?: UsageTotals;
  allowedDomains: string[];
  productionUrlPatterns: RegExp[];
  replayMode?: SessionReplayMode;
  audit?: AuditConfig;
  loginIdentity?: string;
  onBeforeNavigate?: (url: string) => Promise<void> | void;
  onBeforeAction?: (action: ActionDescriptor) => Promise<void> | void;
  readVideoOffsetMs?: () => number | undefined;
}

export interface RunSessionReplayInput {
  page: Page;
  sessionRecording: SessionRecording;
  runId: string;
}

export interface SessionReplaySummary {
  stepsExecuted: number;
  stepsDrifted: number;
  stepsErrored: number;
  stepsSkipped: number;
  findings: Finding[];
}

export async function runSessionReplay(input: RunSessionReplayInput, deps: SessionReplayOrchestratorDeps): Promise<SessionReplaySummary> {
  const { page, sessionRecording, runId } = input;
  const charter = `session-replay: ${sessionRecording.sessionId}`;
  const replayMode = deps.replayMode ?? "live";

  await deps.sessionReplayRunRepo.update(runId, { status: "RUNNING" });

  await installNavigationGuard(page, {
    isNavigationAllowed: buildNavigationAllowedCheck(deps.allowedDomains, deps.productionUrlPatterns),
  });
  if (replayMode === "mocked") {
    await installMockedReplayRoute(page, sessionRecording.networkCaptures ?? []);
  }

  if (page.url() === "about:blank" && sessionRecording.steps[0]?.action !== "navigate") {
    await deps.onBeforeNavigate?.(sessionRecording.targetBaseUrl);
    await page.goto(sessionRecording.targetBaseUrl);
    await settlePage(page);
  }

  const getBaseline = async (screenId: string) => (await deps.baselineRepo.getByScreenIds([screenId]))[0];
  const getExistingFinding = async (dedupKey: string) => (await deps.findingRepo.findByDedupKeys([dedupKey]))[0];

  let stepsExecuted = 0;
  let stepsDrifted = 0;
  let stepsErrored = 0;
  let stepsSkipped = 0;
  const findings: Finding[] = [];
  const runSightings = new Map<string, RunSighting>();

  /**
   * delete-cancel-spec.md §4 gap fix: reads real current status from Mongo, not a cached
   * in-memory value — the whole race this guards against is cancelSessionReplayRun() writing
   * CANCELLED concurrently, from outside this loop entirely. Checked both between steps (an
   * early-exit optimization — confirmed empirically, not assumed, that every Playwright call
   * against a browser.close()'d page throws immediately, so a subsequent step would already
   * degrade to a step-error result on its own; this just avoids grinding through N more
   * already-doomed steps and their Mongo writes) and, load-bearingly, once more right before
   * the final unconditional status write below (the actual fix — without this second check, a
   * cancel landing after the last step's own check but before this function's final write would
   * still get clobbered).
   */
  const isCancelled = async (): Promise<boolean> => (await deps.sessionReplayRunRepo.get(runId))?.status === "CANCELLED";

  for (const step of sessionRecording.steps) {
    const stepInput = {
      page,
      step,
      runId,
      charter,
      runSightings,
      accessibilityEnabled: (deps.audit ?? resolveAuditConfig(process.env)).accessibilityEnabled,
      judge: { ...deps.judgeOptions, clientFactory: deps.judgeClientFactory },
      getBaseline,
      getPageBaselines: (pageId: string) => deps.baselineRepo.getByPageIds([pageId]),
      loginIdentity: deps.loginIdentity,
      getExistingFinding,
      onBeforeNavigate: deps.onBeforeNavigate,
      onBeforeAction: deps.onBeforeAction,
    };

    const videoOffsetMs = deps.readVideoOffsetMs?.();
    let result: SessionReplayStepResult;
    try {
      result = await executeSessionReplayStep(stepInput);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const failure = buildStepFailureFinding(stepInput, `execution error: ${message}`);
      result = { status: "error", findings: [reconcileReplayFinding(failure, await getExistingFinding(failure.dedupKey))] };
    }

    if (result.status === "executed") {
      stepsExecuted++;
    } else if (result.status === "drift") {
      stepsDrifted++;
    } else if (result.status === "skipped") {
      stepsSkipped++;
    } else {
      stepsErrored++;
    }

    if (result.newBaseline) {
      await deps.baselineRepo.upsert(result.newBaseline);
    }
    for (const finding of result.findings) {
      const video = videoOffsetMs === undefined ? {} : { videoRunId: runId, videoOffsetMs };
      const findingWithReplayMode: Finding = finding.status === "DISMISSED" ? finding : { ...finding, ...video, replayMode };
      findings.push(await deps.findingRepo.upsert(findingWithReplayMode));
    }

    await deps.sessionReplayRunRepo.update(runId, {
      summary: { stepsExecuted, stepsDrifted, stepsErrored, stepsSkipped },
      ...(deps.usageTotals ? { llmCallsUsed: deps.usageTotals.llmCallsUsed, costUsd: deps.usageTotals.costUsd } : {}),
    });

    if (await isCancelled()) {
      return { stepsExecuted, stepsDrifted, stepsErrored, stepsSkipped, findings };
    }
  }

  if (await isCancelled()) {
    return { stepsExecuted, stepsDrifted, stepsErrored, stepsSkipped, findings };
  }
  const failedSteps = stepsDrifted + stepsErrored;
  await deps.sessionReplayRunRepo.update(runId, {
    status: failedSteps > 0 ? "FAILED" : "COMPLETED",
    completedAt: new Date(),
    ...(failedSteps > 0 ? { error: `${stepsDrifted} step(s) drifted and ${stepsErrored} step(s) errored` } : {}),
  });

  return { stepsExecuted, stepsDrifted, stepsErrored, stepsSkipped, findings };
}
