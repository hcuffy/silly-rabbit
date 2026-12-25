import type { AgentStopReason } from "./schemas/agentAction.js";
import type { Run } from "./schemas/run.js";

export const AGENT_STOP_REASON_LABELS: Record<AgentStopReason, string> = {
  goal_reported: "Agent reported the goal",
  turn_cap: "Turn cap reached",
  budget_exhausted: "LLM budget exhausted",
  stuck: "Agent got stuck",
  no_actions: "Agent proposed no actions",
  safety_check_aborted: "Halted at a provider safety check",
};

export function describeUnverifiedGoal(run: Pick<Run, "status" | "agent">): string | undefined {
  const { status, agent } = run;
  if (status !== "COMPLETED" || !agent || (agent.goalClaimed && agent.endStateVerified)) {
    return undefined;
  }
  return agent.goalClaimed ? "The page does not confirm the claim" : AGENT_STOP_REASON_LABELS[agent.stopReason];
}
