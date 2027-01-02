import { deriveLoginIdentity, explore, toRecordedLogin, type ActionDescriptor } from "@silly-rabbit/driver";
import type { AgentExploration } from "@silly-rabbit/driver";
import { deriveScreenId, findPageBaseline, needsConfirmation, type CapturedObservation } from "@silly-rabbit/engine";
import {
  lowerBudgetCap,
  resolveAuditConfig,
  type AuditConfig,
  type Run,
  type SessionRecordingStep,
  type RouteScope,
  type RunBudget,
} from "@silly-rabbit/shared";
import type { Browser } from "playwright";
import type { OrchestratorDeps } from "./orchestrator.js";
import type { ResolvedLoginState } from "./profileAuthentication.js";
import { buildRunStep, buildRunVideoRequest } from "./runRecording.js";
import { DEFAULT_STEP_SCREENSHOT_MAX_PER_RUN, DEFAULT_STEP_SCREENSHOT_STORAGE_CAP_BYTES, saveStepScreenshot } from "./stepScreenshotStore.js";
import {
  assertAllowedUrl,
  assertNotDestructive,
  assertNotProductionUrl,
  buildNavigationAllowedCheck,
  DEFAULT_DESTRUCTIVE_PATTERNS,
} from "./safety.js";

export interface RunExecutionScope {
  routes?: RouteScope;
  budget: RunBudget;
  recordVideo?: boolean;
}

export interface RunExplorationInput {
  run: Run;
  deps: OrchestratorDeps;
  scope: RunExecutionScope;
  browser: Browser;
  loginState: ResolvedLoginState | undefined;
  agent?: AgentExploration;
  trail?: ReproTrail;
}

export interface ReproTrail {
  steps: SessionRecordingStep[];
  stepCounts: number[];
}

export function resolveRunAudit(deps: Pick<OrchestratorDeps, "audit">): AuditConfig {
  return deps.audit ?? resolveAuditConfig(process.env);
}

export function exploreForRun(input: RunExplorationInput): Promise<CapturedObservation[]> {
  const { run, deps, scope, browser, loginState, agent, trail } = input;
  const destructivePatterns = deps.destructivePatterns ?? DEFAULT_DESTRUCTIVE_PATTERNS;
  const loginIdentity = deriveLoginIdentity({
    loginCreds: deps.loginCreds,
    hasStoredLogin: loginState !== undefined,
    profileId: deps.profileId,
    authProfile: deps.authProfile,
  });
  return explore({
    charter: run.charter,
    mode: run.mode,
    routes: scope.routes,
    baseUrl: run.targetBaseUrl,
    browser,
    isSuspectObservation: async (observation) => {
      if (run.mode === "smoke") {
        return needsConfirmation(observation, undefined);
      }
      const { screenId, pageId } = deriveScreenId(observation);
      const [[baseline], pageBaselines] = await Promise.all([deps.baselineRepo.getByScreenIds([screenId]), deps.baselineRepo.getByPageIds([pageId])]);
      return needsConfirmation(observation, baseline, findPageBaseline(pageBaselines, pageId, run.id));
    },
    loginCreds: deps.loginCreds,
    storageState: loginState?.storageState,
    storageStateCapturedAt: loginState?.capturedAt,
    loginIdentity,
    loginUrl: deps.loginUrl,
    onAuthOutcome: (authOutcome) => deps.runRepo.updateStatus(run.id, { authOutcome }),
    installRoutes: deps.installRoutes,
    maxSteps: lowerBudgetCap(deps.maxSteps, scope.budget.maxSteps),
    charterNav: deps.charterNav,
    recordVideo: buildRunVideoRequest(run, deps, scope.recordVideo),
    agent,
    audit: resolveRunAudit(deps),
    stepThumbnails: { maxCount: deps.stepScreenshotMaxPerRun ?? DEFAULT_STEP_SCREENSHOT_MAX_PER_RUN },
    onObservation: async (observation, index, context) => {
      const { thumbnail, recordedStepCount, ...stepContext } = context;
      if (trail && recordedStepCount !== undefined) {
        trail.stepCounts[index] = recordedStepCount;
      }
      const hasScreenshot =
        thumbnail !== undefined &&
        (await saveStepScreenshot(deps.screenshotDirectory, {
          runId: run.id,
          stepIndex: index,
          image: thumbnail,
          maxTotalBytes: deps.stepScreenshotStorageCapBytes ?? DEFAULT_STEP_SCREENSHOT_STORAGE_CAP_BYTES,
        }));
      await deps.runRepo.appendStep(run.id, buildRunStep(observation, index, { ...stepContext, hasScreenshot }));
    },
    onRecordedSteps: async (steps) => {
      if (trail) {
        trail.steps = steps;
      }
      const recordedLogin = toRecordedLogin(deps.loginCreds, loginState !== undefined);
      await deps.runRepo.updateStatus(run.id, { recordedSteps: steps, recordedLogin });
    },
    onBeforeNavigate: (url) => {
      assertAllowedUrl(url, deps.allowedDomains);
      assertNotProductionUrl(url, deps.productionUrlPatterns);
    },
    onBeforeAction: (action: ActionDescriptor) => assertNotDestructive(action, destructivePatterns),
    isNavigationAllowed: buildNavigationAllowedCheck(deps.allowedDomains, deps.productionUrlPatterns),
  });
}
