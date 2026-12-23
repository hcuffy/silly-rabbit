import {
  BudgetTracker,
  createBudgetedClientFactory,
  type AnthropicLike,
  type BudgetCaps,
  type JudgeRunOptions,
  type JudgeVideoSource,
  type LlmRuntime,
  type RoutedLlm,
} from "@silly-rabbit/engine";
import type { AgentExploration } from "@silly-rabbit/driver";
import { runAgentLoop, type SafetyCheckGate } from "@silly-rabbit/explorer";
import type { AgentRunSummary, AllowedActions, LlmUsageSummary, RoutingPreference } from "@silly-rabbit/shared";

export const DEFAULT_MAX_AGENT_TURNS = 15;

export interface RunLlmDeps {
  judgeClientFactory: () => AnthropicLike;
  llmRuntime?: LlmRuntime;
  maxAgentTurns?: number;
  agentActionTimeoutMs?: number;
}

export interface AgentRunHandle {
  exploration: AgentExploration;
  budget: BudgetTracker;
  summary(): AgentRunSummary | undefined;
}

export async function resolveRoutedLlm(deps: RunLlmDeps, preference: RoutingPreference | undefined): Promise<RoutedLlm | undefined> {
  return deps.llmRuntime ? deps.llmRuntime.createRouted(preference) : undefined;
}

export function buildJudgeOptions(deps: RunLlmDeps, routed: RoutedLlm | undefined, video?: JudgeVideoSource): JudgeRunOptions {
  if (!routed) {
    return { clientFactory: deps.judgeClientFactory, video };
  }
  return {
    video,
    clientFactory: routed.clientFactory,
    sonnetModel: routed.judgeModels.standard,
    opusModel: routed.judgeModels.escalation,
    modelPricing: routed.pricing,
  };
}

export interface AgentRunInput {
  charter: string;
  routed: RoutedLlm;
  caps: BudgetCaps;
  maxTurns: number;
  actionTimeoutMs?: number;
  allowedActions?: AllowedActions;
  onSafetyCheck?: SafetyCheckGate;
}

export function buildAgentRun(input: AgentRunInput): AgentRunHandle {
  const { charter, routed, caps, maxTurns, actionTimeoutMs, allowedActions, onSafetyCheck } = input;
  const budget = BudgetTracker.fromCaps(caps);
  const clientFactory = createBudgetedClientFactory(routed.clientFactory, budget, routed.pricing);
  let summary: AgentRunSummary | undefined;
  return {
    budget,
    summary: () => summary,
    exploration: {
      actionTimeoutMs,
      allowedActions,
      drive: async (session) => {
        summary = await runAgentLoop(session, {
          charter,
          maxTurns,
          clientFactory,
          selectModel: (request) => routed.router.select(request),
          allowedActions,
          onSafetyCheck,
        });
      },
    },
  };
}

function remainingCap(cap: number | undefined, used: number): number | undefined {
  return cap === undefined ? undefined : Math.max(0, cap - used);
}

export function remainingCaps(caps: BudgetCaps, agent: AgentRunHandle | undefined): BudgetCaps {
  if (!agent) {
    return caps;
  }
  return {
    maxLlmCalls: remainingCap(caps.maxLlmCalls, agent.budget.llmCallsUsed),
    maxUsdPerRun: remainingCap(caps.maxUsdPerRun, agent.budget.costUsd),
  };
}

export interface RunLlmRecord {
  llmUsage?: LlmUsageSummary;
  agent?: AgentRunSummary;
}

export function collectRunLlmRecord(routed: RoutedLlm | undefined, agent: AgentRunHandle | undefined): RunLlmRecord {
  return { llmUsage: routed?.usageSummary(), agent: agent?.summary() };
}
