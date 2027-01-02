import type { AgentPageSession, CapturedObservation } from "@silly-rabbit/engine";
import type { ActionDescriptor, AgentActionKind, AllowedActions, AuthOutcome } from "@silly-rabbit/shared";
import type { Page } from "playwright";
import { assessPageAuthentication, navigateForAuthentication, type StoredLoginApplied } from "../authentication.js";
import type { CaptureHandle } from "../capture.js";
import { createAgentSession, type ObservationContext } from "./agentSession.js";
import { settlePage } from "../settlePage.js";
import type { StepThumbnailOptions } from "../stepThumbnail.js";

export interface AgentExploration {
  drive: (session: AgentPageSession) => Promise<void>;
  allowedActionKinds?: readonly AgentActionKind[];
  allowedActions?: AllowedActions;
  tokenBudget?: number;
  actionTimeoutMs?: number;
}

export interface AgentExplorationInput {
  page: Page;
  capture: CaptureHandle;
  baseUrl: string;
  agent: AgentExploration;
  loginUrl?: string;
  storedLogin?: StoredLoginApplied;
  authAssessed: boolean;
  onAuthOutcome?: (outcome: AuthOutcome) => Promise<void> | void;
  onBeforeNavigate?: (url: string) => Promise<void> | void;
  onBeforeAction?: (action: ActionDescriptor) => Promise<void> | void;
  onObservation?: (observation: CapturedObservation, index: number, context: ObservationContext) => Promise<void> | void;
  readVideoOffsetMs?: () => number | undefined;
  stepThumbnails?: StepThumbnailOptions;
  takeExcludedVisit?: () => boolean;
  onStartPage?: () => Promise<void>;
}

export async function runAgentExploration(input: AgentExplorationInput): Promise<CapturedObservation[]> {
  const { page, baseUrl, storedLogin } = input;
  await input.onBeforeNavigate?.(baseUrl);
  const response = await navigateForAuthentication({ page, url: baseUrl, storedLogin });
  await settlePage(page);
  if (input.takeExcludedVisit?.()) {
    throw new Error("the start page is excluded by routes.exclude; nothing to explore");
  }
  if (!input.authAssessed) {
    const outcome = await assessPageAuthentication({
      page,
      requestedUrl: baseUrl,
      loginUrl: input.loginUrl,
      responseStatus: response?.status(),
      storedLogin,
    });
    await input.onAuthOutcome?.(outcome);
  }

  await input.onStartPage?.();
  const session = createAgentSession({
    page,
    capture: input.capture,
    baseUrl,
    allowedActionKinds: input.agent.allowedActionKinds,
    allowedActions: input.agent.allowedActions,
    tokenBudget: input.agent.tokenBudget,
    actionTimeoutMs: input.agent.actionTimeoutMs,
    onBeforeNavigate: input.onBeforeNavigate,
    onBeforeAction: input.onBeforeAction,
    onObservation: input.onObservation,
    readVideoOffsetMs: input.readVideoOffsetMs,
    stepThumbnails: input.stepThumbnails,
    takeExcludedVisit: input.takeExcludedVisit,
  });
  await input.agent.drive(session);
  return session.observations();
}
