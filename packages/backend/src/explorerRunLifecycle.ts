import {
  establishAuthenticatedSession,
  extractAuthOutcome,
  getTriggeredBy,
  attachSessionCapture,
  installNavigationGuard,
  launchChromium,
  redactNavigationSteps,
  toRecordedLogin,
  type LoginCreds,
} from "@silly-rabbit/driver";
import { createSectionRelocator, locateSection, trackClientUsage, type UsageTotals } from "@silly-rabbit/explorer";
import { EXPLORER_CHARTER_PREFIX, type Run } from "@silly-rabbit/shared";
import type { LlmRuntime } from "@silly-rabbit/engine";
import { randomUUID } from "node:crypto";
import type { Browser, BrowserContext } from "playwright";
import { resolveRunCycleFields } from "./cycleAssignment.js";
import { runExplorerTestRun, type ExplorerOrchestratorDeps } from "./explorerOrchestrator.js";
import { buildNavMapCallbacks } from "./navMapCallbacks.js";
import { sweepAndPersistNavMap } from "./navMapSweep.js";
import { startRunEvidence, type RunEvidenceDeps } from "./runEvidence.js";
import { reserveRunSlot, trackInFlightRun } from "./orchestrator.js";
import { resolveLoginState, type ProfileAuthenticationDeps } from "./profileAuthentication.js";
import { buildJudgeOptions, resolveRoutedLlm } from "./runLlm.js";
import type { CycleRepo } from "./repos/cycleRepo.js";
import type { NavMapRepo } from "./repos/navMapRepo.js";
import type { RunRepo } from "./repos/runRepo.js";
import { assertAllowedUrl, assertNotProductionUrl, buildNavigationAllowedCheck } from "./safety.js";

export interface ExplorerRunLifecycleDeps extends ExplorerOrchestratorDeps, ProfileAuthenticationDeps, RunEvidenceDeps {
  runRepo: RunRepo;
  loginCreds?: LoginCreds;
  storageState?: string;
  installRoutes?: (context: BrowserContext) => Promise<void>;
  maxConcurrentRuns?: number;
  maxLlmCalls?: number;
  maxUsdPerRun?: number;
  navMapRepo?: NavMapRepo;
  llmRuntime?: LlmRuntime;
  cycleRepo?: CycleRepo;
}

interface CancellationEntry {
  browser?: Browser;
  cancelRequested: boolean;
  jobSettled?: Promise<void>;
}

const explorerCancellationRegistry = new Map<string, CancellationEntry>();

export async function cancelExplorerRun(runId: string, deps: ExplorerRunLifecycleDeps): Promise<boolean> {
  const cancelled = await deps.runRepo.cancel(runId);
  if (!cancelled) {
    return false;
  }

  const testRun = await deps.testRunRepo.getByRunId(runId);
  if (testRun) {
    await deps.testRunRepo.cancel(testRun.id);
  }

  const entry = explorerCancellationRegistry.get(runId);
  if (entry) {
    entry.cancelRequested = true;
    if (entry.browser) {
      await entry.browser.close();
    }
    if (entry.jobSettled) {
      await entry.jobSettled.catch(() => {});
    }
  }
  return true;
}

export interface StartExplorerRunInput {
  featureId: string;
  sectionDescription: string;
  targetBaseUrl: string;
  cycleId?: string;
}

export async function startExplorerRun(input: StartExplorerRunInput, deps: ExplorerRunLifecycleDeps): Promise<Run> {
  const releaseSlot = reserveRunSlot(deps.maxConcurrentRuns);
  try {
    const cycleFields = await resolveRunCycleFields(input.cycleId, deps.cycleRepo);
    const run: Run = {
      id: randomUUID(),
      charter: `${EXPLORER_CHARTER_PREFIX}${input.featureId} — "${input.sectionDescription}"`,
      mode: "charter",
      targetBaseUrl: input.targetBaseUrl,
      status: "PENDING",
      startedAt: new Date(),
      stepsUsed: 0,
      llmCallsUsed: 0,
      costUsd: 0,
      triggeredBy: getTriggeredBy(),
      ...cycleFields,
    };
    await deps.runRepo.create(run);

    const job = executeExplorerRun(run, input, deps);
    trackInFlightRun(job);
    // executeExplorerRun's own first line already registered its CancellationEntry synchronously —
    // safe to attach the job promise to it right here, no race (same reasoning as orchestrator.ts).
    const registryEntry = explorerCancellationRegistry.get(run.id);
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
  usage: UsageTotals | undefined;
}

async function runFailed(run: Run, deps: ExplorerRunLifecycleDeps, failure: RunFailure): Promise<void> {
  const { error, usage } = failure;
  try {
    await deps.runRepo.updateStatus(run.id, {
      status: "FAILED",
      finishedAt: new Date(),
      error: error instanceof Error ? error.message : String(error),
      authOutcome: extractAuthOutcome(error),
      ...(usage ? { llmCallsUsed: usage.llmCallsUsed, costUsd: usage.costUsd } : {}),
    });
  } catch (updateError) {
    console.error("explorerRunLifecycle: failed to persist FAILED status for run", run.id, updateError);
  }
}

async function executeExplorerRun(run: Run, input: StartExplorerRunInput, deps: ExplorerRunLifecycleDeps): Promise<void> {
  const registryEntry: CancellationEntry = { cancelRequested: false };
  explorerCancellationRegistry.set(run.id, registryEntry);
  let usage: UsageTotals | undefined;
  try {
    await deps.runRepo.markRunning(run.id);

    assertAllowedUrl(run.targetBaseUrl, deps.allowedDomains);
    assertNotProductionUrl(run.targetBaseUrl, deps.productionUrlPatterns);
    if (deps.loginCreds) {
      assertAllowedUrl(deps.loginCreds.loginUrl, deps.allowedDomains);
      assertNotProductionUrl(deps.loginCreds.loginUrl, deps.productionUrlPatterns);
    }

    if (registryEntry.cancelRequested) {
      return;
    } // cancelled while PENDING — CANCELLED already written by cancelExplorerRun()

    const browser = await launchChromium();
    if (registryEntry.cancelRequested) {
      await browser.close();
      return; // cancelled during launch — CANCELLED already written by cancelExplorerRun()
    }
    registryEntry.browser = browser;
    const evidence = await startRunEvidence(run.id, deps);
    let context: BrowserContext | undefined;
    try {
      const loginState = await resolveLoginState(deps);
      context = await browser.newContext({ ...(loginState ? { storageState: loginState.storageState } : {}), ...evidence.contextOptions });
      if (deps.installRoutes) {
        await deps.installRoutes(context);
      }

      const page = await context.newPage();
      evidence.trackPage(page);
      await installNavigationGuard(page, {
        isNavigationAllowed: buildNavigationAllowedCheck(deps.allowedDomains, deps.productionUrlPatterns),
      });

      const onBeforeNavigate = (url: string): void => {
        assertAllowedUrl(url, deps.allowedDomains);
        assertNotProductionUrl(url, deps.productionUrlPatterns);
      };

      const authOutcome = await establishAuthenticatedSession({
        page,
        targetUrl: run.targetBaseUrl,
        loginCreds: deps.loginCreds,
        loginUrl: deps.loginUrl,
        storedLogin: loginState,
        onBeforeNavigate,
      });
      await deps.runRepo.updateStatus(run.id, { authOutcome });
      await evidence.startTrace(context);
      const recorder = await attachSessionCapture(page, new Date(), new URL(run.targetBaseUrl).origin);
      const onBeforeRecordedNavigate = (url: string): void => {
        onBeforeNavigate(url);
        recorder.noteDirectNavigation(url);
      };

      const routed = await resolveRoutedLlm(deps, undefined);
      const judge = buildJudgeOptions(deps, routed);
      const { clientFactory: trackedJudgeClientFactory, totals } = trackClientUsage(judge.clientFactory, judge.modelPricing, {
        maxLlmCalls: deps.maxLlmCalls,
        maxUsdPerRun: deps.maxUsdPerRun,
      });
      usage = totals;
      const navMap = (await deps.navMapRepo?.getByBaseUrl(run.targetBaseUrl)) ?? undefined;
      const navMapRepo = deps.navMapRepo;

      const landingUrl = page.url();
      const locateOptions = { onBeforeNavigate: onBeforeRecordedNavigate, onBeforeAction: deps.onBeforeAction };
      const located = await locateSection(page, input.sectionDescription, {
        onBeforeNavigate: onBeforeRecordedNavigate,
        onBeforeAction: deps.onBeforeAction,
        llmClientFactory: trackedJudgeClientFactory,
        llmModel: judge.sonnetModel,
        navMap,
        ...buildNavMapCallbacks(navMapRepo, run.targetBaseUrl),
      });
      if (!located) {
        throw new Error(`section "${input.sectionDescription}" not found in navigation`);
      }

      const testRun = await runExplorerTestRun(
        { page, featureId: input.featureId, runId: run.id, runStartedAt: run.startedAt },
        {
          ...deps,
          judgeClientFactory: trackedJudgeClientFactory,
          testPlanModel: judge.sonnetModel ?? deps.testPlanModel,
          outcomeJudgeModel: judge.sonnetModel ?? deps.outcomeJudgeModel,
          isCancelled: () => registryEntry.cancelRequested,
          readVideoOffsetMs: evidence.elapsedMs,
          relocateSection: createSectionRelocator({ page, landingUrl, located, options: locateOptions }),
          onBeforeNavigate: async (url) => {
            await deps.onBeforeNavigate?.(url);
            recorder.noteDirectNavigation(url);
          },
        },
      );

      await recorder.flush();
      await deps.runRepo.updateStatus(run.id, {
        recordedSteps: redactNavigationSteps(recorder.getSteps()),
        recordedLogin: toRecordedLogin(deps.loginCreds, loginState !== undefined),
        status: "COMPLETED",
        finishedAt: new Date(),
        stepsUsed: testRun.checkOutcomes.length,
        llmCallsUsed: totals.llmCallsUsed,
        costUsd: totals.costUsd,
      });

      if (navMapRepo && navMap) {
        const usedEntry = located.matchSource === "map" ? navMap.entries.find((entry) => entry.label === located.matchedLabel) : undefined;
        try {
          await sweepAndPersistNavMap({ page, navMap, navMapRepo, usedEntry, onBeforeNavigate, onBeforeAction: deps.onBeforeAction });
        } catch (error) {
          console.error("navMap sweep failed (non-fatal, run already completed successfully)", error);
        }
      }
    } finally {
      const { hasVideo } = await evidence.finish(context);
      if (hasVideo) {
        await deps.runRepo.updateStatus(run.id, { hasVideo });
      }
      await browser.close();
    }
  } catch (error) {
    if (registryEntry.cancelRequested) {
      return;
    } // CANCELLED already written by cancelExplorerRun(), not a real failure
    await runFailed(run, deps, { error, usage });
  } finally {
    explorerCancellationRegistry.delete(run.id);
  }
}
