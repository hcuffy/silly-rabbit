import type { LlmRuntime } from "@silly-rabbit/engine";
import {
  deriveLoginIdentity,
  buildNotConfiguredOutcome,
  establishAuthenticatedSession,
  extractAuthOutcome,
  type LoginCreds,
  installNavigationGuard,
  launchChromium,
  type ActionDescriptor,
} from "@silly-rabbit/driver";
import type { AnthropicLike } from "@silly-rabbit/engine";
import { trackClientUsage, type UsageTotals } from "@silly-rabbit/explorer";
import type { SessionRecording, SessionReplayRun } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { buildJudgeOptions, resolveRoutedLlm } from "./runLlm.js";
import type { Browser, BrowserContext } from "playwright";
import { resolveSessionReplayRunCycleFields } from "./cycleAssignment.js";
import { startRunEvidence, type RunEvidence, type RunEvidenceDeps } from "./runEvidence.js";
import { runSessionReplay, type SessionReplayMode } from "./sessionReplayOrchestrator.js";
import { reserveRunSlot, trackInFlightRun } from "./orchestrator.js";
import { resolveLoginState, type ProfileAuthenticationDeps } from "./profileAuthentication.js";
import type { BaselineRepo } from "./repos/baselineRepo.js";
import type { CycleRepo } from "./repos/cycleRepo.js";
import type { FindingRepo } from "./repos/findingRepo.js";
import type { SessionRecordingRepo } from "./repos/sessionRecordingRepo.js";
import type { SessionReplayRunRepo } from "./repos/sessionReplayRunRepo.js";
import { assertAllowedUrl, assertNotDestructive, assertNotProductionUrl, buildNavigationAllowedCheck } from "./safety.js";

export interface SessionReplayRunLifecycleDeps extends ProfileAuthenticationDeps, RunEvidenceDeps {
  sessionRecordingRepo: SessionRecordingRepo;
  sessionReplayRunRepo: SessionReplayRunRepo;
  baselineRepo: BaselineRepo;
  findingRepo: FindingRepo;
  judgeClientFactory: () => AnthropicLike;
  allowedDomains: string[];
  productionUrlPatterns: RegExp[];
  installRoutes?: (context: BrowserContext) => Promise<void>;
  storageState?: string;
  loginCreds?: LoginCreds;
  llmRuntime?: LlmRuntime;
  maxConcurrentRuns?: number;
  maxLlmCalls?: number;
  maxUsdPerRun?: number;
  cycleRepo?: CycleRepo;
}

interface CancellationEntry {
  browser?: Browser;
  cancelRequested: boolean;
  jobSettled?: Promise<void>;
}

const sessionReplayCancellationRegistry = new Map<string, CancellationEntry>();

export async function cancelSessionReplayRun(id: string, deps: SessionReplayRunLifecycleDeps): Promise<boolean> {
  const cancelled = await deps.sessionReplayRunRepo.cancel(id);
  if (!cancelled) {
    return false;
  }

  const entry = sessionReplayCancellationRegistry.get(id);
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

export interface StartSessionReplayRunInput {
  sessionId: string;
  replayMode?: SessionReplayMode;
  cycleId?: string;
  allowDestructive?: boolean;
}

export async function startSessionReplayRun(
  input: StartSessionReplayRunInput,
  deps: SessionReplayRunLifecycleDeps,
): Promise<SessionReplayRun | undefined> {
  const sessionRecording = await deps.sessionRecordingRepo.get(input.sessionId);
  if (!sessionRecording) {
    return undefined;
  }

  const releaseSlot = reserveRunSlot(deps.maxConcurrentRuns);
  try {
    const cycleFields = await resolveSessionReplayRunCycleFields(input.cycleId, deps.cycleRepo);
    const run: SessionReplayRun = {
      id: randomUUID(),
      sessionId: input.sessionId,
      replayMode: input.replayMode ?? "live",
      status: "PENDING",
      startedAt: new Date(),
      summary: { stepsExecuted: 0, stepsDrifted: 0, stepsErrored: 0 },
      llmCallsUsed: 0,
      costUsd: 0,
      ...cycleFields,
    };
    await deps.sessionReplayRunRepo.create(run);

    const job = executeSessionReplayRun(run, sessionRecording, { ...deps, allowDestructive: input.allowDestructive === true });
    trackInFlightRun(job);
    // executeSessionReplayRun's own first line already registered its CancellationEntry
    // synchronously — safe to attach the job promise to it right here, no race.
    const registryEntry = sessionReplayCancellationRegistry.get(run.id);
    if (registryEntry) {
      registryEntry.jobSettled = job;
    }

    return run;
  } finally {
    releaseSlot();
  }
}

async function persistUsage(runId: string, totals: UsageTotals, deps: SessionReplayRunLifecycleDeps): Promise<void> {
  try {
    await deps.sessionReplayRunRepo.update(runId, { llmCallsUsed: totals.llmCallsUsed, costUsd: totals.costUsd });
  } catch (error) {
    console.error("sessionReplayRunLifecycle: failed to persist usage for run", runId, error);
  }
}

async function executeSessionReplayRun(
  run: SessionReplayRun,
  sessionRecording: SessionRecording,
  deps: SessionReplayRunLifecycleDeps & { allowDestructive: boolean },
): Promise<void> {
  const registryEntry: CancellationEntry = { cancelRequested: false };
  sessionReplayCancellationRegistry.set(run.id, registryEntry);

  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let evidence: RunEvidence | undefined;
  let totals: UsageTotals = { llmCallsUsed: 0, costUsd: 0 };
  try {
    const judge = buildJudgeOptions(deps, await resolveRoutedLlm(deps, undefined));
    const tracked = trackClientUsage(judge.clientFactory, judge.modelPricing, {
      maxLlmCalls: deps.maxLlmCalls,
      maxUsdPerRun: deps.maxUsdPerRun,
    });
    totals = tracked.totals;
    browser = await launchChromium();
    if (registryEntry.cancelRequested) {
      return; // cancelled during launch — CANCELLED already written by cancelSessionReplayRun()
    }
    registryEntry.browser = browser;
    const loginState = await resolveLoginState(deps);
    evidence = await startRunEvidence(run.id, deps);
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
    const onBeforeAction = (action: ActionDescriptor): void => {
      if (!deps.allowDestructive) {
        assertNotDestructive(action);
      }
    };

    if (deps.loginCreds) {
      onBeforeNavigate(deps.loginCreds.loginUrl);
    }
    const authOutcome =
      deps.loginCreds || loginState
        ? await establishAuthenticatedSession({
            page,
            targetUrl: sessionRecording.targetBaseUrl,
            loginCreds: deps.loginCreds,
            loginUrl: deps.loginUrl,
            storedLogin: loginState,
            onBeforeNavigate,
          })
        : buildNotConfiguredOutcome();
    if ((deps.loginCreds || loginState) && page.url() !== sessionRecording.targetBaseUrl) {
      onBeforeNavigate(sessionRecording.targetBaseUrl);
      await page.goto(sessionRecording.targetBaseUrl);
    }
    await deps.sessionReplayRunRepo.update(run.id, { authOutcome });
    await evidence.startTrace(context);

    await runSessionReplay(
      { page, sessionRecording, runId: run.id },
      {
        baselineRepo: deps.baselineRepo,
        findingRepo: deps.findingRepo,
        sessionReplayRunRepo: deps.sessionReplayRunRepo,
        judgeClientFactory: tracked.clientFactory,
        judgeOptions: judge,
        usageTotals: totals,
        allowedDomains: deps.allowedDomains,
        productionUrlPatterns: deps.productionUrlPatterns,
        replayMode: run.replayMode,
        loginIdentity: deriveLoginIdentity({
          loginCreds: deps.loginCreds,
          hasStoredLogin: loginState !== undefined,
          profileId: deps.profileId,
          authProfile: deps.authProfile,
        }),
        onBeforeNavigate,
        onBeforeAction,
        readVideoOffsetMs: evidence.elapsedMs,
      },
    );
  } catch (error) {
    if (registryEntry.cancelRequested) {
      return;
    } // CANCELLED already written by cancelSessionReplayRun(), not a real failure
    await deps.sessionReplayRunRepo.update(run.id, {
      status: "FAILED",
      completedAt: new Date(),
      error: error instanceof Error ? error.message : String(error),
      authOutcome: extractAuthOutcome(error),
    });
  } finally {
    try {
      const files = await evidence?.finish(context);
      if (files) {
        await deps.sessionReplayRunRepo.update(run.id, files);
      }
      await browser?.close();
    } finally {
      await persistUsage(run.id, totals, deps);
      sessionReplayCancellationRegistry.delete(run.id);
    }
  }
}
