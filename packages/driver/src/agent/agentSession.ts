import {
  AGENT_ACTION_KINDS,
  type ActionDescriptor,
  type AgentAction,
  type AgentActionKind,
  type AgentEndStateExpectation,
  isActionKindAllowed,
  type AllowedActions,
  type BlockedActionRecord,
} from "@silly-rabbit/shared";
import {
  DEFAULT_ARIA_TOKEN_BUDGET,
  type AgentObservation,
  type AgentPageSession,
  type BatchResult,
  type CapturedObservation,
  type EndStateVerification,
} from "@silly-rabbit/engine";
import type { Page } from "playwright";
import { captureObservation, type CaptureHandle } from "../capture.js";
import { captureStepThumbnail, type StepThumbnailOptions } from "../stepThumbnail.js";
import { executeActionBatch } from "./actionExecutor.js";
import { observePage } from "./ariaObservation.js";
import { readEditableTexts } from "./editableTexts.js";
import { createExcludedRouteKeeper } from "./excludedRoute.js";
import { readVisibleBlockTexts } from "./visibleBlockTexts.js";
import { compareStates, digestAria, evaluateEndState, type CapturedSignals } from "./stateVerification.js";
import { settlePage } from "../settlePage.js";

export const DEFAULT_ACTION_TIMEOUT_MS = 5000;

export interface ObservationContext {
  blockedActions: BlockedActionRecord[];
  videoOffsetMs?: number;
  thumbnail?: Buffer;
  recordedStepCount?: number;
}

export interface AgentSessionOptions {
  page: Page;
  capture: CaptureHandle;
  baseUrl: string;
  allowedActionKinds?: readonly AgentActionKind[];
  allowedActions?: AllowedActions;
  tokenBudget?: number;
  actionTimeoutMs?: number;
  onBeforeNavigate?: (url: string) => Promise<void> | void;
  onBeforeAction?: (action: ActionDescriptor) => Promise<void> | void;
  onObservation?: (observation: CapturedObservation, index: number, context: ObservationContext) => Promise<void> | void;
  readVideoOffsetMs?: () => number | undefined;
  stepThumbnails?: StepThumbnailOptions;
  takeExcludedVisit?: () => boolean;
}

export interface DriverAgentSession extends AgentPageSession {
  observations(): CapturedObservation[];
}

async function readAria(page: Page): Promise<string> {
  return page.locator("body").ariaSnapshot();
}

export function createAgentSession(options: AgentSessionOptions): DriverAgentSession {
  const { page, capture } = options;
  const allowedKinds: ReadonlySet<AgentActionKind> = new Set(
    (options.allowedActionKinds ?? AGENT_ACTION_KINDS).filter((kind) => isActionKindAllowed(options.allowedActions, kind)),
  );
  const recorded: CapturedObservation[] = [];
  const keeper = createExcludedRouteKeeper({ page, takeExcludedVisit: options.takeExcludedVisit });
  let visionAvailable = false;
  let stepStartOffsetMs = options.readVideoOffsetMs?.();
  const isInteractionPossible = [...allowedKinds].some((kind) => kind !== "wait");
  let hasObservedInteraction = false;
  const earlierSignals: CapturedSignals = { consoleErrors: [], httpErrors: [] };
  const readFlowSignals = (): CapturedSignals => {
    const current = capture.read();
    return {
      consoleErrors: [...earlierSignals.consoleErrors, ...current.consoleErrors],
      httpErrors: [...earlierSignals.httpErrors, ...current.httpErrors],
    };
  };

  return {
    observations: () => [...recorded],

    async observe(observeOptions): Promise<AgentObservation> {
      await settlePage(page);
      const observation = await keeper.readOnAllowedRoute(() =>
        observePage(page, { ...observeOptions, tokenBudget: options.tokenBudget ?? DEFAULT_ARIA_TOKEN_BUDGET }),
      );
      visionAvailable = observation.screenshotBase64 !== undefined;
      const notice = keeper.notice();
      return notice ? { ...observation, notice } : observation;
    },

    async executeBatch(actions: readonly AgentAction[]): Promise<BatchResult> {
      keeper.clearNotice();
      await keeper.leaveLateLanding();
      Object.assign(earlierSignals, readFlowSignals());
      capture.reset();
      const beforeAria = await readAria(page);
      const before = { url: page.url(), ariaDigest: digestAria(beforeAria) };
      const outcomes = await executeActionBatch(
        {
          page,
          baseUrl: options.baseUrl,
          actionTimeoutMs: options.actionTimeoutMs ?? DEFAULT_ACTION_TIMEOUT_MS,
          visionAvailable,
          allowedKinds,
          allowedActions: options.allowedActions,
          onBeforeNavigate: options.onBeforeNavigate,
          onBeforeAction: options.onBeforeAction,
          takeExcludedVisit: options.takeExcludedVisit,
        },
        actions,
      );
      keeper.trackOutcomes(outcomes);
      await settlePage(page);
      await keeper.leaveLateLanding();
      const afterAria = await readAria(page);
      const transition = compareStates(
        before,
        { url: page.url(), ariaDigest: digestAria(afterAria) },
        {
          signals: capture.read(),
          blank: afterAria.trim().length === 0,
        },
      );
      const hasInteracted = outcomes.some((outcome) => outcome.status === "ok" && outcome.kind !== "wait");
      hasObservedInteraction ||= hasInteracted && (transition.urlChanged || transition.ariaChanged);
      visionAvailable = false;
      return { outcomes, transition, stoppedEarly: outcomes.some((outcome) => outcome.status !== "ok") };
    },

    async recordObservation(): Promise<CapturedObservation> {
      await settlePage(page);
      const wantsThumbnail = recorded.length < (options.stepThumbnails?.maxCount ?? 0);
      const { observation, thumbnail } = await keeper.readOnAllowedRoute(async () => ({
        observation: await captureObservation(page, capture),
        thumbnail: wantsThumbnail ? await captureStepThumbnail(page) : undefined,
      }));
      recorded.push(observation);
      const blockedActions = keeper.takeBlockedActions();
      const videoOffsetMs = stepStartOffsetMs;
      stepStartOffsetMs = options.readVideoOffsetMs?.();
      await options.onObservation?.(observation, recorded.length - 1, { blockedActions, videoOffsetMs, thumbnail });
      return observation;
    },

    async verifyEndState(expectation: AgentEndStateExpectation | undefined): Promise<EndStateVerification> {
      keeper.clearNotice();
      await settlePage(page);
      const verification = await keeper.readOnAllowedRoute(async () => {
        const ariaText = await readAria(page);
        const blockTexts = await readVisibleBlockTexts(page);
        return evaluateEndState(expectation, {
          url: page.url(),
          ariaText,
          blockTexts,
          editableTexts: await readEditableTexts(page),
          blank: ariaText.trim().length === 0,
          signals: readFlowSignals(),
          lacksInteraction: isInteractionPossible && !hasObservedInteraction,
        });
      });
      const notice = keeper.notice();
      return notice ? { ...verification, notes: [...verification.notes, notice] } : verification;
    },
  };
}
