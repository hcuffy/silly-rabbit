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
import { executeActionBatch } from "./actionExecutor.js";
import { observePage } from "./ariaObservation.js";
import { compareStates, digestAria, evaluateEndState } from "./stateVerification.js";

export const DEFAULT_ACTION_TIMEOUT_MS = 5000;
const NETWORK_SETTLE_TIMEOUT_MS = 3000;

export interface ObservationContext {
  blockedActions: BlockedActionRecord[];
  videoOffsetMs?: number;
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
  let pendingBlockedActions: BlockedActionRecord[] = [];
  let visionAvailable = false;

  return {
    observations: () => [...recorded],

    async observe(observeOptions): Promise<AgentObservation> {
      const observation = await observePage(page, { ...observeOptions, tokenBudget: options.tokenBudget ?? DEFAULT_ARIA_TOKEN_BUDGET });
      visionAvailable = observation.screenshotBase64 !== undefined;
      return observation;
    },

    async executeBatch(actions: readonly AgentAction[]): Promise<BatchResult> {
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
        },
        actions,
      );
      pendingBlockedActions.push(
        ...outcomes
          .filter((outcome) => outcome.status === "blocked")
          .map((outcome) => ({ kind: outcome.kind, description: outcome.description, reason: outcome.detail ?? "blocked" })),
      );
      await page.waitForLoadState("networkidle", { timeout: NETWORK_SETTLE_TIMEOUT_MS }).catch(() => undefined);
      const afterAria = await readAria(page);
      const transition = compareStates(
        before,
        { url: page.url(), ariaDigest: digestAria(afterAria) },
        {
          signals: capture.read(),
          blank: afterAria.trim().length === 0,
        },
      );
      visionAvailable = false;
      return { outcomes, transition, stoppedEarly: outcomes.some((outcome) => outcome.status !== "ok") };
    },

    async recordObservation(): Promise<CapturedObservation> {
      await page.waitForLoadState("networkidle", { timeout: NETWORK_SETTLE_TIMEOUT_MS }).catch(() => undefined);
      const observation = await captureObservation(page, capture);
      recorded.push(observation);
      const blockedActions = pendingBlockedActions;
      pendingBlockedActions = [];
      await options.onObservation?.(observation, recorded.length - 1, { blockedActions, videoOffsetMs: options.readVideoOffsetMs?.() });
      return observation;
    },

    async verifyEndState(expectation: AgentEndStateExpectation | undefined): Promise<EndStateVerification> {
      const ariaText = await readAria(page);
      return evaluateEndState(expectation, { url: page.url(), ariaText, blank: ariaText.trim().length === 0, signals: capture.read() });
    },
  };
}
