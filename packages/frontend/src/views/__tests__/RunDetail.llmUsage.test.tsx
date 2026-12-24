import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunDetail } from "../RunDetail.js";
import { openRunTab } from "./openRunTab.js";

const RUN_ID = "3f0b6c44-0e62-4a43-a3a2-6b9d0a0a1c11";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function makeRunDetail(overrides: Record<string, unknown> = {}) {
  return {
    id: RUN_ID,
    charter: "sign in and open the list",
    mode: "agent",
    targetBaseUrl: "https://dev.example",
    status: "COMPLETED",
    startedAt: "2026-01-01T00:00:00.000Z",
    stepsUsed: 2,
    llmCallsUsed: 3,
    costUsd: 0.0123,
    testRun: null,
    findings: [],
    ...overrides,
  };
}

function renderRunDetail(detail: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) =>
      Promise.resolve(
        url.includes("/findings/stats") ? jsonResponse({ newCount: 0, suppressedCount: 0, agree: 0, disagree: 0 }) : jsonResponse(detail),
      ),
    ),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RunDetail runId={RUN_ID} />
    </QueryClientProvider>,
  );
}

const USAGE = {
  routing: "auto",
  entries: [
    { providerId: "xai", model: "grok-4-fast", calls: 2, inputTokens: 2400, outputTokens: 180, costUsd: 0.00057 },
    { providerId: "anthropic", model: "claude-sonnet-4-6", calls: 1, inputTokens: 1000, outputTokens: 200, costUsd: 0.006 },
  ],
  totalInputTokens: 3400,
  totalOutputTokens: 380,
};

describe("RunDetail — provider, model and token usage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the routing choice, per-model calls and tokens, and the totals", async () => {
    renderRunDetail(makeRunDetail({ llmUsage: USAGE }));
    await openRunTab("Details");

    const section = await screen.findByRole("region", { name: "Model usage" });
    expect(within(section).getByText(/Routing: Auto \(cheapest first\)/)).toBeInTheDocument();
    expect(within(section).getByText(/3,400 input tokens/)).toBeInTheDocument();
    expect(within(section).getByText(/380 output tokens/)).toBeInTheDocument();
    const rows = within(section).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(within(rows[1] as HTMLElement).getByText("grok-4-fast")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("xAI Grok (API key)")).toBeInTheDocument();
    expect(within(rows[2] as HTMLElement).getByText("claude-sonnet-4-6")).toBeInTheDocument();
    expect(within(rows[2] as HTMLElement).getByText("$0.0060")).toBeInTheDocument();
  });

  it("states plainly when a run made no LLM calls", async () => {
    renderRunDetail(
      makeRunDetail({
        mode: "smoke",
        llmCallsUsed: 0,
        costUsd: 0,
        llmUsage: { routing: "auto", entries: [], totalInputTokens: 0, totalOutputTokens: 0 },
      }),
    );
    await openRunTab("Details");

    expect(await screen.findByText("No LLM calls were made for this run.")).toBeInTheDocument();
  });

  it("omits the usage panel for runs recorded before routing existed", async () => {
    renderRunDetail(makeRunDetail({ mode: "charter" }));
    await openRunTab("Details");

    await screen.findByRole("region", { name: "Run metadata" });
    expect(screen.queryByRole("region", { name: "Model usage" })).not.toBeInTheDocument();
  });

  it("shows a verified agent goal", async () => {
    renderRunDetail(
      makeRunDetail({
        llmUsage: USAGE,
        agent: { turnsUsed: 2, actionsExecuted: 3, stopReason: "goal_reported", goalClaimed: true, endStateVerified: true, verificationNotes: [] },
      }),
    );
    await openRunTab("Details");
    const section = await screen.findByRole("region", { name: "Agent summary" });
    expect(within(section).getByText(/Agent reported the goal · 2 turns · 3 actions executed/)).toBeInTheDocument();
    expect(within(section).getByText("Verified by script against the real page.")).toBeInTheDocument();
  });

  it("flags a goal claim the script could not verify and lists why", async () => {
    renderRunDetail(
      makeRunDetail({
        agent: {
          turnsUsed: 1,
          actionsExecuted: 0,
          stopReason: "goal_reported",
          goalClaimed: true,
          endStateVerified: false,
          verificationNotes: ['expected the text "Order confirmed" to be visible but it is not in the page'],
        },
      }),
    );
    await openRunTab("Details");
    const section = await screen.findByRole("region", { name: "Agent summary" });
    expect(within(section).getByText(/Not verified/)).toBeInTheDocument();
    expect(within(section).getByText(/Order confirmed/)).toBeInTheDocument();
  });

  it("shows the Agent mode badge", async () => {
    renderRunDetail(makeRunDetail());
    expect(await screen.findByText("Mode: Agent")).toBeInTheDocument();
  });
});
