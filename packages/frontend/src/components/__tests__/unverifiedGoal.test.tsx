import { describeUnverifiedGoal, type AgentRunSummary } from "@silly-rabbit/shared";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatusBadge } from "../StatusBadge.js";
import { StatusIcon } from "../StatusIcon.js";

function makeAgent(overrides: Partial<AgentRunSummary> = {}): AgentRunSummary {
  return {
    turnsUsed: 15,
    actionsExecuted: 12,
    stopReason: "turn_cap",
    goalClaimed: false,
    endStateVerified: false,
    verificationNotes: [],
    actionsBlockedByScenario: 0,
    safetyChecksRaised: 0,
    ...overrides,
  };
}

describe("unverified agent goal", () => {
  it("replaces the green completed badge when the turn cap is reached", () => {
    render(<StatusBadge status="COMPLETED" unverifiedGoalReason={describeUnverifiedGoal({ status: "COMPLETED", agent: makeAgent() })} />);

    const badge = screen.getByText("Goal not verified · Turn cap reached");
    expect(badge).toHaveClass("status-badge--unverified");
    expect(badge).not.toHaveClass("status-badge--completed");
  });

  it("flags a claimed goal the page does not confirm", () => {
    const agent = makeAgent({ stopReason: "goal_reported", goalClaimed: true });

    expect(describeUnverifiedGoal({ status: "COMPLETED", agent })).toBe("The claim was not verified");
  });

  it("leaves verified, non-agent and failed runs alone", () => {
    const verified = makeAgent({ stopReason: "goal_reported", goalClaimed: true, endStateVerified: true });

    expect(describeUnverifiedGoal({ status: "COMPLETED", agent: verified })).toBeUndefined();
    expect(describeUnverifiedGoal({ status: "COMPLETED" })).toBeUndefined();
    expect(describeUnverifiedGoal({ status: "FAILED", agent: makeAgent() })).toBeUndefined();
  });

  it("marks the run list icon as unverified", () => {
    render(<StatusIcon status="COMPLETED" unverifiedGoalReason="Turn cap reached" />);

    expect(screen.getByRole("img", { name: "Goal not verified: Turn cap reached" })).toHaveClass("status-icon--unverified");
  });

  it("hides a decorative icon from screen readers", () => {
    render(<StatusIcon status="COMPLETED" unverifiedGoalReason="Turn cap reached" decorative />);

    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
});
