import type { AgentRunSummary, Run } from "@silly-rabbit/shared";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { parseRun } from "../../lib/parseRun.js";
import { AgentSummaryPanel } from "../AgentSummaryPanel.js";
import { AllowedActionsPanel } from "../AllowedActionsPanel.js";
import { JudgeEvidencePanel } from "../JudgeEvidencePanel.js";
import { RunStepTimeline } from "../RunStepTimeline.js";
import { StatusBadge } from "../StatusBadge.js";

const SUMMARY: AgentRunSummary = {
  turnsUsed: 3,
  actionsExecuted: 2,
  stopReason: "goal_reported",
  goalClaimed: true,
  endStateVerified: true,
  verificationNotes: [],
  actionsBlockedByScenario: 0,
  safetyChecksRaised: 0,
};

describe("JudgeEvidencePanel", () => {
  it("says the judge watched the video, with the model and size", () => {
    render(<JudgeEvidencePanel evidence={{ mode: "video", model: "gpt-6.3-astra", videoBytes: 3 * 1024 * 1024 }} />);
    expect(screen.getByLabelText("Judge evidence")).toHaveTextContent("watched the session recording (gpt-6.3-astra, 3.0 MiB)");
  });

  it("handles a video verdict with no model or size recorded", () => {
    render(<JudgeEvidencePanel evidence={{ mode: "video" }} />);
    expect(screen.getByLabelText("Judge evidence")).toHaveTextContent("The judge watched the session recording.");
  });

  it.each([
    ["no_video", /no video was recorded/],
    ["video_over_cap", /larger than the judge video size cap/],
    ["video_unreadable", /could not be read/],
    ["model_without_video_support", /does not accept video input/],
    ["provider_rejected_video", /provider rejected the video, so the judge retried without it/],
  ] as const)("explains the %s fallback in plain words", (fallbackReason, pattern) => {
    render(<JudgeEvidencePanel evidence={{ mode: "stills", fallbackReason }} />);
    expect(screen.getByLabelText("Judge evidence")).toHaveTextContent(pattern);
  });

  it("states whether a screenshot was attached to the stills", () => {
    const { rerender } = render(<JudgeEvidencePanel evidence={{ mode: "stills", stillsAttached: true }} />);
    expect(screen.getByLabelText("Judge evidence")).toHaveTextContent("end-state screenshot plus the accessibility-tree diff");
    rerender(<JudgeEvidencePanel evidence={{ mode: "stills", stillsAttached: false }} />);
    expect(screen.getByLabelText("Judge evidence")).toHaveTextContent("accessibility-tree diff only");
  });
});

describe("AllowedActionsPanel", () => {
  it("lists the allowed kinds and targets and reminds that the destructive guard still applies", () => {
    render(<AllowedActionsPanel allowedActions={{ kinds: ["click"], targets: [{ role: "button", name: "Save*" }] }} />);
    const panel = screen.getByLabelText("Scenario allowlist");
    expect(within(panel).getAllByRole("listitem").length).toBeGreaterThanOrEqual(2);
    expect(panel).toHaveTextContent("click");
    expect(panel).toHaveTextContent("Save*");
    expect(panel).toHaveTextContent("destructive-action guard still applies");
  });
});

describe("AgentSummaryPanel — new counters", () => {
  it("shows scenario-blocked actions and raised safety checks only when non-zero", () => {
    const { rerender } = render(<AgentSummaryPanel summary={SUMMARY} />);
    expect(screen.queryByText(/blocked by the scenario allowlist/)).not.toBeInTheDocument();
    expect(screen.queryByText(/safety check/)).not.toBeInTheDocument();

    rerender(<AgentSummaryPanel summary={{ ...SUMMARY, actionsBlockedByScenario: 1, safetyChecksRaised: 2 }} />);
    expect(screen.getByText("1 action blocked by the scenario allowlist")).toBeInTheDocument();
    expect(screen.getByText("2 provider safety checks raised")).toBeInTheDocument();
  });

  it("labels the safety-check abort stop reason", () => {
    render(<AgentSummaryPanel summary={{ ...SUMMARY, stopReason: "safety_check_aborted", goalClaimed: false, endStateVerified: false }} />);
    expect(screen.getByText(/Halted at a provider safety check/)).toBeInTheDocument();
  });
});

describe("RunStepTimeline — blocked actions", () => {
  it("lists the actions the scenario allowlist blocked under the step they happened on", () => {
    render(
      <RunStepTimeline
        runId="run-1"
        status="COMPLETED"
        steps={[
          { index: 0, url: "https://dev.example/", observedAt: new Date(), consoleErrorCount: 0, httpErrorCount: 0 },
          {
            index: 1,
            url: "https://dev.example/next",
            observedAt: new Date(),
            consoleErrorCount: 0,
            httpErrorCount: 0,
            blockedActions: [{ kind: "click", description: 'click button "Remove user"', reason: "outside this scenario's allowed targets" }],
          },
        ]}
      />,
    );

    const blocked = screen.getByRole("list", { name: "Blocked actions on step 2" });
    expect(blocked).toHaveTextContent('Blocked click button "Remove user": outside this scenario\'s allowed targets');
    expect(screen.queryByRole("list", { name: "Blocked actions on step 1" })).not.toBeInTheDocument();
  });
});

describe("StatusBadge — awaiting safety confirmation", () => {
  it("renders a readable label and its own tint class", () => {
    render(<StatusBadge status="AWAITING_SAFETY_CONFIRMATION" />);
    const badge = screen.getByText("AWAITING SAFETY CONFIRMATION");
    expect(badge).toHaveClass("status-badge", "status-badge--awaiting_safety_confirmation");
  });
});

describe("parseRun — safety pause", () => {
  const RAW = {
    id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
    charter: "agent run",
    mode: "agent",
    targetBaseUrl: "https://dev.example",
    status: "AWAITING_SAFETY_CONFIRMATION",
    startedAt: "2026-01-01T00:00:00.000Z",
    stepsUsed: 0,
    llmCallsUsed: 0,
    costUsd: 0,
    safetyPause: {
      providerId: "openai",
      model: "gpt-6.3-astra",
      checks: [{ id: "sc_1", message: "m" }],
      pausedAt: "2026-01-01T00:00:01.000Z",
      expiresAt: "2026-01-01T00:15:01.000Z",
      resolution: "approved",
      resolvedAt: "2026-01-01T00:02:00.000Z",
    },
    allowedActions: { kinds: ["click"] },
    judgeEvidence: { mode: "stills", fallbackReason: "no_video" },
  };

  it("revives every safetyPause date into a Date and keeps the new run fields", () => {
    const run: Run = parseRun(RAW);
    expect(run.safetyPause?.pausedAt).toBeInstanceOf(Date);
    expect(run.safetyPause?.expiresAt).toEqual(new Date("2026-01-01T00:15:01.000Z"));
    expect(run.safetyPause?.resolvedAt).toBeInstanceOf(Date);
    expect(run.safetyPause?.resolution).toBe("approved");
    expect(run.allowedActions).toEqual({ kinds: ["click"] });
    expect(run.judgeEvidence).toMatchObject({ mode: "stills", fallbackReason: "no_video" });
  });

  it("still parses runs that have no safety pause", () => {
    expect(parseRun({ ...RAW, safetyPause: undefined, status: "RUNNING" }).safetyPause).toBeUndefined();
  });
});
