import type { Finding } from "@silly-rabbit/shared";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FindingTriageButtons } from "../FindingTriageButtons.js";

const FINDING: Finding = {
  id: "finding-1",
  runId: "run-1",
  screenId: "screen-1",
  featureId: "locations",
  type: "STATE_DIVERGENCE",
  evidence: {},
  dedupKey: "dedup-1",
  status: "NEW",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

describe("FindingTriageButtons — keyboard operation", () => {
  it("reaches every action by Tab and activates it with Enter or Space", async () => {
    const user = userEvent.setup();
    const onFeedback = vi.fn();
    const onAcceptBaseline = vi.fn();
    render(<FindingTriageButtons finding={FINDING} pending={false} onFeedback={onFeedback} onAcceptBaseline={onAcceptBaseline} />);

    await user.tab();
    await user.keyboard("{Enter}");
    await user.tab();
    await user.keyboard(" ");
    await user.tab();
    await user.keyboard("{Enter}");
    await user.tab();
    await user.keyboard(" ");

    expect(onFeedback.mock.calls).toEqual([["confirmed_issue"], ["intended_behavior"], ["dismiss"]]);
    expect(onAcceptBaseline).toHaveBeenCalledTimes(1);
  });

  it("keeps focus on the pressed button while saving and ignores repeated presses", async () => {
    const user = userEvent.setup();
    const onFeedback = vi.fn();
    const onAcceptBaseline = vi.fn();
    const props = { finding: FINDING, onFeedback, onAcceptBaseline };
    const { rerender } = render(<FindingTriageButtons {...props} pending={false} />);
    const dismiss = screen.getByRole("button", { name: "Dismiss" });
    dismiss.focus();

    rerender(<FindingTriageButtons {...props} pending />);
    for (const button of screen.getAllByRole("button")) {
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).not.toHaveAttribute("disabled");
    }
    await user.keyboard("{Enter} ");
    await user.click(screen.getByRole("button", { name: "Accept as baseline" }));

    expect(onFeedback).not.toHaveBeenCalled();
    expect(onAcceptBaseline).not.toHaveBeenCalled();
  });

  it("stays focusable but inert once the finding is dismissed", async () => {
    const user = userEvent.setup();
    const onFeedback = vi.fn();
    render(<FindingTriageButtons finding={{ ...FINDING, status: "DISMISSED" }} pending={false} onFeedback={onFeedback} />);
    const dismiss = screen.getByRole("button", { name: "Dismiss" });

    dismiss.focus();
    await user.keyboard("{Enter}");

    expect(dismiss).toHaveFocus();
    expect(onFeedback).not.toHaveBeenCalled();
  });
});
