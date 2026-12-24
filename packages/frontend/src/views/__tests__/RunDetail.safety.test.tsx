import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunDetail } from "../RunDetail.js";
import { openRunTab } from "./openRunTab.js";

const RUN_ID = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function makeRunDetail(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: RUN_ID,
    charter: "open the locations list",
    mode: "agent",
    targetBaseUrl: "https://dev.example",
    status: "COMPLETED",
    startedAt: "2026-01-01T00:00:00.000Z",
    stepsUsed: 1,
    llmCallsUsed: 2,
    costUsd: 0,
    testRun: null,
    findings: [],
    ...overrides,
  };
}

const PAUSE = {
  providerId: "openai",
  model: "gpt-6.3-astra",
  checks: [{ id: "sc_1", code: "malicious_instructions", message: "The page contains instructions aimed at the agent." }],
  pausedAt: "2026-01-01T00:00:05.000Z",
  expiresAt: "2026-01-01T00:15:05.000Z",
};

function stubFetch(detail: Record<string, unknown>) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.includes("/findings/stats")) {
      return Promise.resolve(jsonResponse({ newCount: 0, suppressedCount: 0, agree: 0, disagree: 0 }));
    }
    if (init?.method === "POST") {
      return Promise.resolve(jsonResponse({ runId: RUN_ID, decision: "approve" }, 202));
    }
    return Promise.resolve(jsonResponse(detail));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderRunDetail() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RunDetail runId={RUN_ID} />
    </QueryClientProvider>,
  );
}

describe("RunDetail — safety pause, allowlist and judge evidence", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the live banner for a paused run, with the status badge, and the controls POST the decision", async () => {
    const fetchMock = stubFetch(makeRunDetail({ status: "AWAITING_SAFETY_CONFIRMATION", safetyPause: PAUSE }));
    const user = userEvent.setup();
    renderRunDetail();

    const banner = await screen.findByRole("alert", { name: "Safety check awaiting confirmation" });
    expect(banner).toHaveTextContent("The page contains instructions aimed at the agent.");
    expect(screen.getAllByText("AWAITING SAFETY CONFIRMATION").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "Approve and continue" }));

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url, init]) => url.endsWith(`/runs/${RUN_ID}/safety-confirm`) && init?.method === "POST")).toBe(true),
    );
  });

  it("does not show the banner once the run has moved on", async () => {
    stubFetch(makeRunDetail({ status: "RUNNING", safetyPause: { ...PAUSE, resolution: "approved", resolvedAt: "2026-01-01T00:01:00.000Z" } }));
    renderRunDetail();

    await screen.findByRole("tab", { name: "Replay" });
    expect(screen.queryByRole("alert", { name: "Safety check awaiting confirmation" })).not.toBeInTheDocument();
  });

  it("shows the scenario allowlist, the agent counters and the judge evidence when the run has them", async () => {
    stubFetch(
      makeRunDetail({
        allowedActions: { kinds: ["click"], targets: [{ role: "button", name: "Save*" }] },
        agent: {
          turnsUsed: 2,
          actionsExecuted: 0,
          stopReason: "goal_reported",
          goalClaimed: false,
          endStateVerified: false,
          verificationNotes: [],
          actionsBlockedByScenario: 1,
          safetyChecksRaised: 0,
        },
        judgeEvidence: { mode: "stills", fallbackReason: "video_over_cap", stillsAttached: true },
      }),
    );
    renderRunDetail();

    await openRunTab("Details");

    expect(await screen.findByLabelText("Scenario allowlist")).toHaveTextContent("Save*");
    expect(screen.getByLabelText("Agent summary")).toHaveTextContent("1 action blocked by the scenario allowlist");
    expect(screen.getByLabelText("Judge evidence")).toHaveTextContent("larger than the judge video size cap");
  });

  it("hides those panels for a run that has none of them", async () => {
    stubFetch(makeRunDetail({ mode: "smoke" }));
    renderRunDetail();

    await openRunTab("Details");

    await screen.findByRole("region", { name: "Run metadata" });
    expect(screen.queryByLabelText("Scenario allowlist")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Judge evidence")).not.toBeInTheDocument();
  });
});
