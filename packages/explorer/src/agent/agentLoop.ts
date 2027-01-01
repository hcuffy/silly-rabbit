import {
  BudgetExhaustedError,
  NoProviderConfiguredError,
  type AgentObservation,
  type AgentPageSession,
  type AnthropicVisionLike,
  type RoutingRequest,
  type SafetyCheckAcknowledgement,
} from "@silly-rabbit/engine";
import type { AgentRunSummary, AgentStopReason, AgentTurn, AllowedActions, ProviderSelection } from "@silly-rabbit/shared";
import { buildAgentPrompt, summarizeBatch, type TurnRecord } from "./agentPrompt.js";
import { AGENT_TURN_TOOL_NAME, buildAgentTurnTool, parseAgentTurn } from "./agentTurnTool.js";
import { runWithSafetyGate, type SafetyCheckGate } from "./safetyCheckGate.js";
import { lockSuccessCriteria, type LockedSuccessCriteria } from "./successCriteria.js";

export const STUCK_ABORT_THRESHOLD = 6;
export const MAX_CONSECUTIVE_NO_ACTION_TURNS = 2;
export const MAX_CONSECUTIVE_INFRA_FAILURES = 3;
const TURN_MAX_TOKENS = 1500;

export interface AgentLoopOptions {
  charter: string;
  maxTurns: number;
  clientFactory: () => AnthropicVisionLike;
  selectModel: (request: RoutingRequest) => ProviderSelection | undefined;
  onSafetyCheck?: SafetyCheckGate;
  allowedActions?: AllowedActions;
}

interface LoopState {
  actionsBlockedByScenario: number;
  safetyChecksRaised: number;
  turnsUsed: number;
  actionsExecuted: number;
  consecutiveFailures: number;
  consecutiveNoActionTurns: number;
  consecutiveInfraFailures: number;
  wantsVision: boolean;
  recordedObservations: number;
  history: TurnRecord[];
  successCriteria?: LockedSuccessCriteria;
}

type TurnOutcome =
  { kind: "continue" } | { kind: "stop"; stopReason: AgentStopReason; summary?: Pick<AgentRunSummary, "endStateVerified" | "verificationNotes"> };

async function observeForTurn(session: AgentPageSession, wantsVision: boolean): Promise<AgentObservation> {
  const observation = await session.observe({ includeScreenshot: wantsVision });
  if (observation.aria.ambiguous && observation.screenshotBase64 === undefined) {
    return session.observe({ includeScreenshot: true });
  }
  return observation;
}

interface TurnContext {
  selection: ProviderSelection;
  observation: AgentObservation;
}

interface LoopContext {
  session: AgentPageSession;
  options: AgentLoopOptions;
}

async function chooseTurnContext(loop: LoopContext, state: LoopState, observation: AgentObservation): Promise<TurnContext> {
  const { session, options } = loop;
  const request = { purpose: "navigation", consecutiveFailures: state.consecutiveFailures } as const;
  if (observation.screenshotBase64 !== undefined) {
    const visionSelection = options.selectModel({ ...request, requiresVision: true });
    if (visionSelection) {
      return { selection: visionSelection, observation };
    }
    const textSelection = options.selectModel({ ...request, requiresVision: false });
    if (textSelection) {
      return { selection: textSelection, observation: await session.observe({ includeScreenshot: false }) };
    }
    throw new NoProviderConfiguredError("agent navigation");
  }
  const selection = options.selectModel({ ...request, requiresVision: false });
  if (!selection) {
    throw new NoProviderConfiguredError("agent navigation");
  }
  return { selection, observation };
}

async function requestTurn(
  loop: LoopContext,
  state: LoopState,
  context: TurnContext & { acknowledged: readonly SafetyCheckAcknowledgement[] },
): Promise<AgentTurn | undefined> {
  const { options } = loop;
  const { selection, observation, acknowledged } = context;
  state.successCriteria ??= await lockSuccessCriteria({
    client: options.clientFactory(),
    model: selection.model,
    charter: options.charter,
    startPage: observation,
    acknowledged,
  });
  const response = await options.clientFactory().messages.create({
    ...(acknowledged.length > 0 ? { acknowledgedSafetyChecks: acknowledged } : {}),
    model: selection.model,
    max_tokens: TURN_MAX_TOKENS,
    tools: [buildAgentTurnTool()],
    tool_choice: { type: "tool", name: AGENT_TURN_TOOL_NAME },
    messages: [
      {
        role: "user",
        content: buildAgentPrompt({
          charter: options.charter,
          turn: state.turnsUsed,
          maxTurns: options.maxTurns,
          history: state.history,
          observation,
          allowedActions: options.allowedActions,
        }),
      },
    ],
  });
  return parseAgentTurn(response);
}

async function runBatchTurn(session: AgentPageSession, turn: AgentTurn, state: LoopState): Promise<void> {
  const batch = await session.executeBatch(turn.actions ?? []);
  await session.recordObservation();
  state.recordedObservations += 1;
  state.actionsExecuted += batch.outcomes.filter((outcome) => outcome.status === "ok").length;
  state.actionsBlockedByScenario += batch.outcomes.filter((outcome) => outcome.status === "blocked" && outcome.guard === "SCENARIO_ALLOWLIST").length;
  state.history.push(summarizeBatch(state.turnsUsed, batch));
  const hadProblem = batch.outcomes.some((outcome) => outcome.status === "failed" || outcome.status === "blocked");
  const madeNoProgress = !batch.transition.urlChanged && !batch.transition.ariaChanged;
  state.consecutiveFailures = hadProblem || madeNoProgress ? state.consecutiveFailures + 1 : 0;
}

async function reportGoal(session: AgentPageSession, state: LoopState): Promise<TurnOutcome> {
  if (state.recordedObservations === 0) {
    await session.recordObservation();
    state.recordedObservations += 1;
  }
  const verification = await session.verifyEndState(state.successCriteria?.expectation);
  return { kind: "stop", stopReason: "goal_reported", summary: { endStateVerified: verification.verified, verificationNotes: verification.notes } };
}

async function playTurn(session: AgentPageSession, options: AgentLoopOptions, state: LoopState): Promise<TurnOutcome> {
  const observation = await observeForTurn(session, state.wantsVision);
  state.wantsVision = false;
  let turn: AgentTurn | undefined;
  try {
    const loop = { session, options };
    const turnContext = await chooseTurnContext(loop, state, observation);
    const counters = { raised: 0 };
    const gated = await runWithSafetyGate(
      (acknowledged) => requestTurn(loop, state, { ...turnContext, acknowledged }),
      options.onSafetyCheck,
      counters,
    );
    state.safetyChecksRaised += counters.raised;
    if (gated.kind === "aborted") {
      return { kind: "stop", stopReason: "safety_check_aborted", summary: { endStateVerified: false, verificationNotes: [gated.note] } };
    }
    turn = gated.value;
    state.consecutiveInfraFailures = 0;
  } catch (error) {
    if (error instanceof BudgetExhaustedError) {
      return { kind: "stop", stopReason: "budget_exhausted" };
    }
    state.consecutiveInfraFailures += 1;
    state.consecutiveFailures += 1;
    if (state.consecutiveInfraFailures >= MAX_CONSECUTIVE_INFRA_FAILURES || error instanceof NoProviderConfiguredError) {
      throw error;
    }
    return { kind: "continue" };
  }
  if (!turn) {
    state.consecutiveFailures += 1;
    state.history.push({
      turn: state.turnsUsed,
      summary: "your previous reply was not a valid turn; use the submit_turn tool with the documented shape",
    });
    return { kind: "continue" };
  }
  state.wantsVision = turn.needsVision ?? false;
  if (turn.goalReached) {
    return reportGoal(session, state);
  }
  if (!turn.actions || turn.actions.length === 0) {
    state.consecutiveFailures += 1;
    state.consecutiveNoActionTurns += 1;
    return state.consecutiveNoActionTurns >= MAX_CONSECUTIVE_NO_ACTION_TURNS ? { kind: "stop", stopReason: "no_actions" } : { kind: "continue" };
  }
  state.consecutiveNoActionTurns = 0;
  await runBatchTurn(session, turn, state);
  return state.consecutiveFailures >= STUCK_ABORT_THRESHOLD ? { kind: "stop", stopReason: "stuck" } : { kind: "continue" };
}

function buildSummary(state: LoopState, outcome: Extract<TurnOutcome, { kind: "stop" }>): AgentRunSummary {
  const goalClaimed = outcome.stopReason === "goal_reported";
  return {
    turnsUsed: state.turnsUsed,
    actionsExecuted: state.actionsExecuted,
    stopReason: outcome.stopReason,
    goalClaimed,
    endStateVerified: outcome.summary?.endStateVerified ?? false,
    verificationNotes: outcome.summary?.verificationNotes ?? [`the agent stopped (${outcome.stopReason}) without reporting the goal`],
    actionsBlockedByScenario: state.actionsBlockedByScenario,
    safetyChecksRaised: state.safetyChecksRaised,
  };
}

export async function runAgentLoop(session: AgentPageSession, options: AgentLoopOptions): Promise<AgentRunSummary> {
  const state: LoopState = {
    turnsUsed: 0,
    actionsExecuted: 0,
    consecutiveFailures: 0,
    consecutiveNoActionTurns: 0,
    consecutiveInfraFailures: 0,
    actionsBlockedByScenario: 0,
    safetyChecksRaised: 0,
    wantsVision: false,
    recordedObservations: 0,
    history: [],
  };
  while (state.turnsUsed < options.maxTurns) {
    state.turnsUsed += 1;
    const outcome = await playTurn(session, options, state);
    if (outcome.kind === "stop") {
      return buildSummary(state, outcome);
    }
  }
  return buildSummary(state, { kind: "stop", stopReason: "turn_cap" });
}
