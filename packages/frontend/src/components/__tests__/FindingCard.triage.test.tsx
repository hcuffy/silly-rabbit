import type { Finding } from "@silly-rabbit/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FindingCard } from "../FindingCard.js";

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    runId: "run-1",
    screenId: "screen-1",
    type: "STATE_DIVERGENCE",
    verdict: "REGRESSION",
    severity: "HIGH",
    reasoning: "button removed",
    confidence: 0.9,
    evidence: { ariaSnapshot: '- heading "Locations"' },
    dedupKey: "dedup-1",
    status: "NEW",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (nextUi: React.ReactElement) => <QueryClientProvider client={queryClient}>{nextUi}</QueryClientProvider>;
  const rendered = render(wrap(ui));
  return { ...rendered, rerender: (nextUi: React.ReactElement) => rendered.rerender(wrap(nextUi)) };
}

describe("FindingCard — triage, labels and evidence", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("selects itself when clicked and when focus moves inside it", async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    renderWithClient(
      <ul>
        <FindingCard finding={makeFinding({ reasoning: "button removed" })} onSelect={onSelect} onFeedback={vi.fn()} />
      </ul>,
    );

    await user.click(screen.getByText("button removed"));
    expect(onSelect).toHaveBeenCalledTimes(1);

    await user.tab();
    expect(onSelect.mock.calls.length).toBeGreaterThan(1);
  });

  it("marks the active card with aria-current", () => {
    renderWithClient(
      <ul>
        <FindingCard finding={makeFinding()} isActive />
      </ul>,
    );
    expect(screen.getByRole("listitem")).toHaveAttribute("aria-current", "true");
  });

  it("offers Confirm, Intended and Dismiss on an explorer finding and reports each verdict", async () => {
    const onFeedback = vi.fn();
    const user = userEvent.setup();
    renderWithClient(
      <ul>
        <FindingCard finding={makeFinding({ featureId: "locations" })} onFeedback={onFeedback} />
      </ul>,
    );

    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await user.click(screen.getByRole("button", { name: "Intended" }));
    await user.click(screen.getByRole("button", { name: "Dismiss" }));

    expect(onFeedback.mock.calls).toEqual([["confirmed_issue"], ["intended_behavior"], ["dismiss"]]);
  });

  it("offers only Dismiss on a finding without a feature, matching the keyboard shortcuts", () => {
    renderWithClient(
      <ul>
        <FindingCard finding={makeFinding({ featureId: undefined })} onFeedback={vi.fn()} />
      </ul>,
    );

    expect(screen.getByRole("button", { name: "Dismiss" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Confirm" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Intended" })).not.toBeInTheDocument();
  });

  it("shows the recorded human verdict as pressed, disables every button while feedback is pending and Dismiss once dismissed", () => {
    const { rerender } = renderWithClient(
      <ul>
        <FindingCard finding={makeFinding({ featureId: "locations", humanVerdict: "confirmed_issue" })} onFeedback={vi.fn()} />
      </ul>,
    );
    expect(screen.getByRole("button", { name: "Confirm" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Intended" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Confirmed issue")).toBeInTheDocument();

    rerender(
      <ul>
        <FindingCard finding={makeFinding({ featureId: "locations" })} onFeedback={vi.fn()} feedbackPending />
      </ul>,
    );
    for (const name of ["Confirm", "Intended", "Dismiss"]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-disabled", "true");
    }

    rerender(
      <ul>
        <FindingCard finding={makeFinding({ featureId: "locations", status: "DISMISSED" })} onFeedback={vi.fn()} />
      </ul>,
    );
    expect(screen.getByRole("button", { name: "Dismiss" })).toHaveAttribute("aria-disabled", "true");
  });

  it("renders no triage buttons when no feedback handler is supplied", () => {
    renderWithClient(
      <ul>
        <FindingCard finding={makeFinding({ featureId: "locations" })} />
      </ul>,
    );
    expect(screen.queryByRole("group", { name: "Triage this finding" })).not.toBeInTheDocument();
  });

  it("maps audit rules to human labels and keeps the raw rule id inside the evidence disclosure", async () => {
    const user = userEvent.setup();
    renderWithClient(
      <ul>
        <FindingCard
          finding={makeFinding({
            type: "SECURITY",
            severity: "MEDIUM",
            verdict: undefined,
            audit: { rule: "csp-missing", summary: "CSP header is missing", origin: "https://dev.example" },
          })}
        />
      </ul>,
    );

    expect(screen.getByText("Missing Content-Security-Policy")).toBeInTheDocument();
    expect(screen.getByText("Security")).toBeInTheDocument();
    expect(screen.getByText("Medium")).toBeInTheDocument();
    expect(screen.getByText("CSP header is missing")).toBeInTheDocument();

    const disclosure = screen.getByText(/^Evidence ·/);
    expect(screen.getByText("csp-missing")).not.toBeVisible();
    await user.click(disclosure);
    expect(screen.getByText("csp-missing")).toBeVisible();
    expect(screen.getByText("https://dev.example")).toBeVisible();
  });

  it("expands to show the actual console messages and network errors, not just counts", async () => {
    const user = userEvent.setup();
    renderWithClient(
      <ul>
        <FindingCard
          finding={makeFinding({
            type: "CONSOLE_ERROR",
            evidence: {
              consoleMessages: ["Uncaught TypeError: x is undefined", "Failed to load resource"],
              networkErrors: [
                { method: "POST", url: "https://dev.example/api/save", status: 500 },
                { url: "https://dev.example/api/list", status: 404 },
              ],
            },
          })}
        />
      </ul>,
    );

    expect(screen.getByText("Console error")).toBeInTheDocument();
    const summary = screen.getByText("Evidence · 2 console messages, 2 network errors");
    expect(screen.getByText("Uncaught TypeError: x is undefined")).not.toBeVisible();

    await user.click(summary);

    const evidence = summary.closest("details") as HTMLElement;
    expect(within(evidence).getByText("Uncaught TypeError: x is undefined")).toBeVisible();
    expect(within(evidence).getByText("Failed to load resource")).toBeVisible();
    expect(within(evidence).getByText("POST https://dev.example/api/save → 500")).toBeVisible();
    expect(within(evidence).getByText("GET https://dev.example/api/list → 404")).toBeVisible();
  });

  it("says plainly when a finding recorded no evidence", () => {
    renderWithClient(
      <ul>
        <FindingCard finding={makeFinding({ evidence: {} })} />
      </ul>,
    );
    expect(screen.getByText("No evidence recorded.")).toBeInTheDocument();
    expect(screen.queryByText(/^Evidence ·/)).not.toBeInTheDocument();
  });
});
