import { deriveScreenId, NoProviderConfiguredError, originOf, runEngineLoop, type CapturedObservation, type RoutedLlm } from "@silly-rabbit/engine";
import { extractAuthOutcome, getTriggeredBy, launchChromium, type CharterNavConfig, type LoginCreds } from "@silly-rabbit/driver";
import {
  DEFAULT_RUN_MODE,
  lowerBudgetCap,
  pickQuickLaunchRunFields,
  type AllowedActions,
  type AuditConfig,
  type Run,
  type RouteScope,
  type RoutingPreference,
  type RunBudget,
  type RunMode,
} from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import type { Browser, BrowserContext } from "playwright";
import { resolveRunCycleFields } from "./cycleAssignment.js";
import { assertRunConfig } from "./runConfig.js";
import { buildRunJudgeVideoSource } from "./runJudgeVideo.js";
import type { RunRecordingDeps } from "./runRecording.js";
import { requestSafetyConfirmation } from "./safetyConfirmation.js";
import { settleSafetyGate } from "./safetyGate.js";
import { stopExploration } from "./stopExploration.js";
import { persistAppMap } from "./persistAppMap.js";
import { resolveLoginState, type ProfileAuthenticationDeps } from "./profileAuthentication.js";
import type { AppMapRepo } from "./repos/appMapRepo.js";
import type { BaselineRepo } from "./repos/baselineRepo.js";
import type { CycleRepo } from "./repos/cycleRepo.js";
import type { FindingRepo } from "./repos/findingRepo.js";
import { attachBaselineScreenshots, attachReproSpecs, attachScreenshots, type ScreenInfo } from "./runArtifacts.js";
import { reserveRunSlot, trackInFlightRun } from "./runConcurrency.js";
import { exploreForRun, resolveRunAudit, type RunExecutionScope } from "./runExploration.js";
import {
  buildAgentRun,
  buildJudgeOptions,
  collectRunLlmRecord,
  DEFAULT_MAX_AGENT_TURNS,
  remainingCaps,
  resolveRoutedLlm,
  type AgentRunHandle,
  type RunLlmDeps,
  type RunLlmRecord,
} from "./runLlm.js";
import { assertAllowedUrl, assertNotProductionUrl } from "./safety.js";

export { RunCapacityError, waitForInFlightRuns, trackInFlightRun, reserveRunSlot } from "./runConcurrency.js";

export interface OrchestratorDeps extends ProfileAuthenticationDeps, RunLlmDeps, RunRecordingDeps {
  findingRepo: FindingRepo;
  baselineRepo: BaselineRepo;
  appMapRepo: AppMapRepo;
  cycleRepo?: CycleRepo;
  reproSpecDirectory: string;
  screenshotDirectory: string;
  screenshotStorageCapBytes: number;
  maxLlmCalls?: number;
  maxUsdPerRun?: number;
  maxConcurrentRuns?: number;
  allowedDomains: string[];
  productionUrlPatterns: RegExp[];
  destructivePatterns?: string[];
  maxSteps?: number;
  loginCreds?: LoginCreds;
  storageState?: string;
  installRoutes?: (context: BrowserContext) => Promise<void>;
  charterNav?: CharterNavConfig;
  judgeVideoMaxBytes?: number;
  safetyConfirmTimeoutMs?: number;
  audit?: AuditConfig;
}

export interface StartRunInput extends Pick<Run, "pillars" | "authProfile"> {
  charter: string;
  mode?: RunMode;
  routes?: RouteScope;
  budget?: RunBudget;
  recordVideo?: boolean;
  routing?: RoutingPreference;
  allowedActions?: AllowedActions;
  targetBaseUrl: string;
  cycleId?: string;
}

interface CancellationEntry {
  browser?: Browser;
  cancelRequested: boolean;
  jobSettled?: Promise<void>;
}

const runCancellationRegistry = new Map<string, CancellationEntry>();

/**
 * Atomically flips the DB status first (RunRepo.cancel's conditional update is the single
 * source of truth for "was this actually cancellable") — only if that succeeds does this touch
 * the in-memory registry, so a run that already reached COMPLETED/FAILED is never disturbed.
 * PENDING (no browser yet) and RUNNING (browser launched) both come through here; executeRun's
 * own two checkpoints (before and immediately after chromium.launch()) are what make the
 * PENDING case actually prevent the launch, not just flip a status the run ignores.
 */
export async function cancelRun(id: string, deps: OrchestratorDeps): Promise<boolean> {
  const cancelled = await deps.runRepo.cancel(id);
  const entry = runCancellationRegistry.get(id);
  if (!cancelled) {
    await entry?.jobSettled?.catch(() => {});
    return false;
  }

  if (entry) {
    entry.cancelRequested = true;
    settleSafetyGate(id, "cancelled");
    await stopExploration(entry.browser);
    if (entry.jobSettled) {
      await entry.jobSettled.catch(() => {});
    }
  }
  return true;
}

export async function startRun(input: StartRunInput, deps: OrchestratorDeps, reservedSlot?: () => void): Promise<Run> {
  assertRunConfig(input.mode ?? DEFAULT_RUN_MODE, input.allowedActions);
  const releaseSlot = reservedSlot ?? reserveRunSlot(deps.maxConcurrentRuns);
  try {
    const cycleFields = await resolveRunCycleFields(input.cycleId, deps.cycleRepo);
    const run: Run = {
      id: randomUUID(),
      charter: input.charter,
      mode: input.mode ?? DEFAULT_RUN_MODE,
      targetBaseUrl: input.targetBaseUrl,
      status: "PENDING",
      startedAt: new Date(),
      stepsUsed: 0,
      llmCallsUsed: 0,
      costUsd: 0,
      triggeredBy: getTriggeredBy(),
      ...(input.routing ? { routing: input.routing } : {}),
      ...(input.allowedActions ? { allowedActions: input.allowedActions } : {}),
      ...pickQuickLaunchRunFields(input),
      ...cycleFields,
    };
    await deps.runRepo.create(run);

    const job: Promise<void> = executeRun(run, deps, { routes: input.routes, budget: input.budget ?? {}, recordVideo: input.recordVideo });
    trackInFlightRun(job);
    // executeRun's own first line already registered its CancellationEntry synchronously —
    // safe to attach the job promise to it right here, no race.
    const registryEntry = runCancellationRegistry.get(run.id);
    if (registryEntry) {
      registryEntry.jobSettled = job;
    }

    return run;
  } finally {
    releaseSlot();
  }
}

interface RunFailure {
  error: unknown;
  record: RunLlmRecord;
}

async function runFailed(run: Run, deps: OrchestratorDeps, failure: RunFailure): Promise<void> {
  const { error, record } = failure;
  try {
    await deps.runRepo.updateStatus(run.id, {
      status: "FAILED",
      finishedAt: new Date(),
      error: error instanceof Error ? error.message : String(error),
      authOutcome: extractAuthOutcome(error),
      ...record,
    });
  } catch (updateError) {
    console.error("orchestrator: failed to persist FAILED status for run", run.id, updateError);
  }
}

async function executeRun(run: Run, deps: OrchestratorDeps, scope: RunExecutionScope): Promise<void> {
  const registryEntry: CancellationEntry = { cancelRequested: false };
  runCancellationRegistry.set(run.id, registryEntry);
  let routed: RoutedLlm | undefined;
  let agent: AgentRunHandle | undefined;
  try {
    await deps.runRepo.markRunning(run.id);

    assertAllowedUrl(run.targetBaseUrl, deps.allowedDomains);
    assertNotProductionUrl(run.targetBaseUrl, deps.productionUrlPatterns);
    if (deps.loginCreds) {
      assertAllowedUrl(deps.loginCreds.loginUrl, deps.allowedDomains);
      assertNotProductionUrl(deps.loginCreds.loginUrl, deps.productionUrlPatterns);
    }

    routed = await resolveRoutedLlm(deps, run.routing);
    const caps = {
      maxLlmCalls: lowerBudgetCap(deps.maxLlmCalls, scope.budget.maxLlmCalls),
      maxUsdPerRun: lowerBudgetCap(deps.maxUsdPerRun, scope.budget.maxUsdPerRun),
    };
    if (run.mode === "agent") {
      if (!routed?.router.select({ purpose: "navigation" })) {
        throw new NoProviderConfiguredError("agent navigation");
      }
      const maxTurns = Math.min(deps.maxAgentTurns ?? DEFAULT_MAX_AGENT_TURNS, lowerBudgetCap(deps.maxSteps, scope.budget.maxSteps) ?? Infinity);
      agent = buildAgentRun({
        charter: run.charter,
        routed,
        caps,
        maxTurns,
        actionTimeoutMs: deps.agentActionTimeoutMs,
        allowedActions: run.allowedActions,
        onSafetyCheck: (event) => requestSafetyConfirmation(run, event, deps),
      });
    }

    const loginState = await resolveLoginState(deps);

    if (registryEntry.cancelRequested) {
      return;
    } // cancelled while PENDING — CANCELLED already written by cancelRun()

    const browser = await launchChromium();
    if (registryEntry.cancelRequested) {
      await browser.close();
      return; // cancelled during launch — CANCELLED already written by cancelRun()
    }
    registryEntry.browser = browser;

    let observations: CapturedObservation[];
    try {
      observations = await exploreForRun({ run, deps, scope, browser, loginState, agent: agent?.exploration });
    } finally {
      await browser.close();
    }
    if (registryEntry.cancelRequested) {
      return;
    }

    await deps.runRepo.updateStatus(run.id, { phase: "JUDGING" });
    const screens: ScreenInfo[] = observations.map((observation) => ({ observation, ...deriveScreenId(observation) }));
    const screenIds = screens.map((screen) => screen.screenId);

    const origins = [...new Set(observations.map((observation) => originOf(observation.url)))];
    const [screenBaselines, pageBaselines, existingFindings] = await Promise.all([
      deps.baselineRepo.getByScreenIds(screenIds),
      deps.baselineRepo.getByPageIds(observations.map((observation) => deriveScreenId(observation).pageId)),
      deps.findingRepo.findForScreensAndAuditOrigins(screenIds, origins),
    ]);

    const output = await runEngineLoop({
      runId: run.id,
      charter: run.charter,
      mode: run.mode,
      observations,
      existingBaselines: [...screenBaselines, ...pageBaselines],
      existingFindings,
      audit: resolveRunAudit(deps),
      judge: buildJudgeOptions(deps, routed, buildRunJudgeVideoSource(run, deps)),
      ...remainingCaps(caps, agent),
    });

    const findingsWithRepro = await attachReproSpecs(output.findings, screens, deps.reproSpecDirectory);
    const findingsWithScreenshots = await attachScreenshots(findingsWithRepro, screens, deps);
    const baselinesWithScreenshots = await attachBaselineScreenshots(output.baselines, screens, deps);
    await Promise.all(baselinesWithScreenshots.map((baseline) => deps.baselineRepo.upsert(baseline)));
    await Promise.all(findingsWithScreenshots.map((finding) => deps.findingRepo.upsert(finding)));
    await persistAppMap(screens, run.targetBaseUrl, deps.appMapRepo);

    await deps.runRepo.updateStatus(run.id, {
      status: "COMPLETED",
      finishedAt: new Date(),
      stepsUsed: observations.length,
      llmCallsUsed: output.llmCallsUsed + (agent?.budget.llmCallsUsed ?? 0),
      costUsd: output.costUsd + (agent?.budget.costUsd ?? 0),
      judgeEvidence: output.judgeEvidence,
      performanceSummary: output.performanceSummary,
      ...collectRunLlmRecord(routed, agent),
    });
  } catch (error) {
    if (registryEntry.cancelRequested) {
      return;
    } // CANCELLED already written by cancelRun(), not a real failure
    await runFailed(run, deps, { error, record: collectRunLlmRecord(routed, agent) });
  } finally {
    runCancellationRegistry.delete(run.id);
  }
}
