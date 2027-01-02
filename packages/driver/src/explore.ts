import { SafetyViolation } from "@silly-rabbit/shared";
import { findFirstNode, parseAriaSnapshot, type CapturedObservation } from "@silly-rabbit/engine";
import { DEFAULT_RUN_MODE, resolveAuditConfig, type AuthOutcome } from "@silly-rabbit/shared";
import {
  AuthenticationFailedError,
  assessPageAuthentication,
  loginWithCredentials,
  navigateForAuthentication,
  type StoredLoginApplied,
} from "./authentication.js";
import { runAgentExploration } from "./agent/agentExploration.js";
import { attachAudit } from "./audit/auditHandle.js";
import { flushLateAudit } from "./audit/lateSignals.js";
import { toGuardedUrl } from "./agent/guardDestinations.js";
import { attachCapture, captureObservation } from "./capture.js";
import { deriveLoginIdentity } from "./loginIdentity.js";
import { createStepRecorder } from "./stepRecorder.js";
import { captureConfirmed, retryOnce } from "./confirmCapture.js";
import { resolveExplorationPlan } from "./explorationPlan.js";
import { installNavigationGuard } from "./navigationGuard.js";
import { isRouteExcluded } from "./routeScope.js";
import { buildRouteNavigationCheck } from "./routeNavigationCheck.js";
import { closeContextAndFinalizeVideo, startVideoRecording } from "./videoRecording.js";
import { startRunTrace, type StopRunTrace } from "./runTrace.js";
import { settlePage } from "./settlePage.js";
import { captureStepThumbnail } from "./stepThumbnail.js";

import type { ExploreOptions } from "./exploreTypes.js";

export type { ActionDescriptor, ExploreOptions } from "./exploreTypes.js";

interface RouteFailure {
  videoOffsetMs: number | undefined;
  url: string;
  error: Error;
}

export async function explore(options: ExploreOptions): Promise<CapturedObservation[]> {
  const mode = options.mode ?? DEFAULT_RUN_MODE;
  if (mode === "agent" && !options.agent) {
    throw new Error("agent mode needs an LLM-driven agent; it is available through the dashboard backend, not this entry point");
  }
  const plan = options.agent
    ? { name: "agent", steps: [] }
    : resolveExplorationPlan({ mode, charter: options.charter, nav: options.charterNav, routes: options.routes });
  const steps = options.maxSteps !== undefined ? plan.steps.slice(0, options.maxSteps) : plan.steps;
  const useStorageState = options.loginCreds === undefined && options.storageState !== undefined;
  const storedLogin: StoredLoginApplied | undefined = useStorageState ? { capturedAt: options.storageStateCapturedAt } : undefined;
  const identity = options.loginIdentity ?? deriveLoginIdentity({ loginCreds: options.loginCreds, hasStoredLogin: useStorageState });
  const recording = options.recordVideo ? await startVideoRecording(options.recordVideo) : undefined;
  const context = await options.browser
    .newContext({
      ...(useStorageState ? { storageState: options.storageState } : {}),
      ...recording?.contextOptions,
    })
    .catch(async (error: unknown) => {
      await recording?.finalize();
      throw error;
    });

  let stopTrace: StopRunTrace | undefined;
  try {
    if (options.installRoutes) {
      await options.installRoutes(context);
    }

    const page = await context.newPage();
    recording?.trackPage(page);
    let excludedRouteBlocked = false;
    const isNavigationAllowed = buildRouteNavigationCheck(options, () => {
      excludedRouteBlocked = true;
    });
    if (isNavigationAllowed) {
      await installNavigationGuard(page, { isNavigationAllowed });
    }
    const handle = attachCapture(page, await attachAudit(page, options.audit ?? resolveAuditConfig(process.env)), identity);

    const takeExcludedVisit = (): boolean => {
      const excluded = excludedRouteBlocked || isRouteExcluded(page.url(), options.routes?.exclude);
      excludedRouteBlocked = false;
      if (excluded) {
        handle.reset();
      }
      return excluded;
    };

    let authOutcome: AuthOutcome | undefined;
    if (options.loginCreds) {
      authOutcome = await loginWithCredentials(page, options.loginCreds, options.onBeforeNavigate);
      await options.onAuthOutcome?.(authOutcome);
    }

    stopTrace = await startRunTrace(context, { videoPath: options.recordVideo?.destinationPath, secret: options.loginCreds?.password });

    if (options.agent) {
      excludedRouteBlocked = false;
      const recorder = createStepRecorder(options);
      const agentObservations = await runAgentExploration({
        page,
        capture: handle,
        baseUrl: options.baseUrl,
        agent: options.agent,
        loginUrl: options.loginUrl,
        storedLogin,
        authAssessed: authOutcome !== undefined,
        onAuthOutcome: options.onAuthOutcome,
        onBeforeNavigate: async (url) => {
          await options.onBeforeNavigate?.(url);
          recorder.noteDirectNavigation(url);
        },
        onBeforeAction: options.onBeforeAction,
        onStartPage: () => recorder.start(page),
        onObservation: async (observation, index, context) => {
          const recordedStepCount = await recorder.flush();
          await options.onObservation?.(observation, index, { ...context, recordedStepCount });
        },
        stepThumbnails: options.stepThumbnails,
        readVideoOffsetMs: () => recording?.elapsedMs(),
        takeExcludedVisit,
      });
      await recorder.finish();
      await flushLateAudit(agentObservations, handle.audit);
      return agentObservations;
    }

    const observations: CapturedObservation[] = [];

    const routeFailures: RouteFailure[] = [];

    function noteRouteFailure(failure: { url: string; error: unknown; videoOffsetMs: number | undefined }): void {
      const { url, error } = failure;
      if (error instanceof AuthenticationFailedError || page.isClosed()) {
        throw error;
      }
      routeFailures.push({ url, error: error instanceof Error ? error : new Error(String(error)), videoOffsetMs: failure.videoOffsetMs });
    }

    async function visitStep(step: (typeof steps)[number]): Promise<void> {
      const videoOffsetMs = recording?.elapsedMs();
      handle.reset();
      let requestedUrl: string | undefined;
      let responseStatus: number | undefined;
      let recoveredNavigation = false;
      excludedRouteBlocked = false;
      if (step.kind === "navigate") {
        requestedUrl = `${options.baseUrl}${step.path}`;
        if (isRouteExcluded(requestedUrl, options.routes?.exclude)) {
          return;
        }
        await options.onBeforeNavigate?.(requestedUrl);
        try {
          const navigation = { page, url: requestedUrl, storedLogin };
          const { result, recovered } = await retryOnce({
            page,
            attempt: () => navigateForAuthentication(navigation),
            isFinal: (error) => excludedRouteBlocked || error instanceof AuthenticationFailedError,
          });
          recoveredNavigation = recovered;
          responseStatus = result?.status();
        } catch (error) {
          if (!excludedRouteBlocked) {
            noteRouteFailure({ url: requestedUrl, error, videoOffsetMs });
          }
          return;
        }
      } else {
        if (isRouteExcluded(page.url(), options.routes?.exclude)) {
          return;
        }
        const snapshot = await page.ariaSnapshot();
        const tree = parseAriaSnapshot(snapshot);
        const firstLink = findFirstNode(tree, (node) => node.role === "link");
        const accessibleName = firstLink?.name ?? "";
        const link = page.getByRole("link").first();
        const firstHref = firstLink ? await link.getAttribute("href").catch(() => null) : null;
        const targetUrl = firstHref && URL.canParse(firstHref, page.url()) ? toGuardedUrl(firstHref, page.url()) : undefined;
        await options.onBeforeAction?.({ role: "link", accessibleName, targetUrl });

        try {
          const href = await link.getAttribute("href");
          if (href) {
            const resolvedUrl = new URL(href, page.url()).toString();
            if (isRouteExcluded(resolvedUrl, options.routes?.exclude)) {
              return;
            }
            await options.onBeforeNavigate?.(resolvedUrl);
          }
          await link.click();
        } catch (error) {
          if (error instanceof SafetyViolation) {
            throw error;
          }
          noteRouteFailure({ url: page.url(), error, videoOffsetMs });
          return;
        }
      }
      await settlePage(page);
      if (excludedRouteBlocked || isRouteExcluded(page.url(), options.routes?.exclude)) {
        return;
      }
      if (authOutcome === undefined) {
        const assessment = { page, requestedUrl: requestedUrl ?? page.url(), loginUrl: options.loginUrl, responseStatus, storedLogin };
        authOutcome = await assessPageAuthentication(assessment);
        await options.onAuthOutcome?.(authOutcome);
      }
      const captured = await captureConfirmed({
        page,
        capture: () => captureObservation(page, handle),
        isSuspect: options.isSuspectObservation,
        canReload: step.kind === "navigate",
      });
      const observation = recoveredNavigation ? { ...captured, flaky: true } : captured;
      const wantsThumbnail = observations.length < (options.stepThumbnails?.maxCount ?? 0);
      const thumbnail = wantsThumbnail ? await captureStepThumbnail(page) : undefined;
      observations.push(observation);
      await options.onObservation?.(observation, observations.length - 1, { blockedActions: [], videoOffsetMs, thumbnail });
    }

    for (const step of steps) {
      await visitStep(step);
    }
    if (observations.length === 0 && routeFailures[0]) {
      throw routeFailures[0].error;
    }
    await flushLateAudit(observations, handle.audit);
    for (const failure of routeFailures) {
      const observation: CapturedObservation = {
        url: failure.url,
        ariaSnapshot: "",
        documentTitle: "",
        isBlank: false,
        loadFailed: true,
        consoleErrors: [`route failed to load: ${failure.error.message}`],
        ...(identity ? { identity } : {}),
      };
      observations.push(observation);
      await options.onObservation?.(observation, observations.length - 1, { blockedActions: [], videoOffsetMs: failure.videoOffsetMs });
    }

    if (observations.length === 0 && steps.length > 0) {
      throw new Error("every planned route is excluded by routes.exclude; nothing to visit");
    }
    return observations;
  } finally {
    await stopTrace?.();
    await closeContextAndFinalizeVideo(context, recording);
  }
}
