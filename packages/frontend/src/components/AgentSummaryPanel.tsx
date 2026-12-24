import type { AgentRunSummary, AgentStopReason } from "@silly-rabbit/shared";

const STOP_REASON_LABELS: Record<AgentStopReason, string> = {
  goal_reported: "Agent reported the goal",
  turn_cap: "Turn cap reached",
  budget_exhausted: "LLM budget exhausted",
  stuck: "Agent got stuck",
  no_actions: "Agent proposed no actions",
  safety_check_aborted: "Halted at a provider safety check",
};

function describeVerification(summary: AgentRunSummary): string {
  if (!summary.goalClaimed) {
    return "No goal was claimed.";
  }
  return summary.endStateVerified ? "Verified by script against the real page." : "Not verified — the page does not confirm the claim.";
}

export function AgentSummaryPanel({ summary }: { summary: AgentRunSummary }) {
  return (
    <section className="agent-summary" aria-label="Agent summary">
      <h3>Agent summary</h3>
      <p className="finding-stats">
        {STOP_REASON_LABELS[summary.stopReason]} · {summary.turnsUsed} turn{summary.turnsUsed === 1 ? "" : "s"} · {summary.actionsExecuted} action
        {summary.actionsExecuted === 1 ? "" : "s"} executed
      </p>
      {summary.actionsBlockedByScenario > 0 && (
        <p className="form-error">
          {summary.actionsBlockedByScenario} action{summary.actionsBlockedByScenario === 1 ? "" : "s"} blocked by the scenario allowlist
        </p>
      )}
      {summary.safetyChecksRaised > 0 && (
        <p>
          {summary.safetyChecksRaised} provider safety check{summary.safetyChecksRaised === 1 ? "" : "s"} raised
        </p>
      )}
      <p className={summary.goalClaimed && !summary.endStateVerified ? "form-error" : undefined}>{describeVerification(summary)}</p>
      {summary.verificationNotes.length > 0 && (
        <ul>
          {summary.verificationNotes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
