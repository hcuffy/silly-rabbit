import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunHistory } from "../RunHistory.js";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function makeRun(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    charter: "check the locations flow",
    mode: "agent",
    targetBaseUrl: "https://staging.example.org:8443/app",
    status: "COMPLETED",
    startedAt: "2026-01-01T10:30:00.000Z",
    stepsUsed: 4,
    llmCallsUsed: 3,
    costUsd: 0.0031,
    ...overrides,
  };
}

function renderHistory(response: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(jsonResponse(response))),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <RunHistory />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("RunHistory — target and mode columns", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows each run's target hostname and mode, and a compact cost", async () => {
    renderHistory({ runs: [makeRun("9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d")], total: 1 });

    const headers = (await screen.findAllByRole("columnheader")).map((header) => header.textContent);
    expect(headers).toEqual(["#", "Run", "Target", "Mode", "Charter", "Status", "Triggered by", "Time", "Steps", "LLM calls", "Cost"]);

    const row = screen.getAllByRole("row").find((candidate) => candidate.getAttribute("tabindex") === "0") as HTMLElement;
    expect(within(row).getByText("staging.example.org")).toBeInTheDocument();
    expect(within(row).getByText("Agent")).toBeInTheDocument();
    expect(within(row).getByText("<$0.01")).toBeInTheDocument();
  });

  it("wraps the wide table in a horizontally scrollable container", async () => {
    const { container } = renderHistory({ runs: [makeRun("9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d")], total: 1 });

    await screen.findByRole("table");
    const scroller = container.querySelector(".run-history__scroll");
    expect(scroller).not.toBeNull();
    expect(scroller?.querySelector("table.run-history")).not.toBeNull();
  });

  it("points an empty history at the New audit page instead of 'above'", async () => {
    renderHistory({ runs: [], total: 0 });

    const link = await screen.findByRole("link", { name: "start your first audit" });
    expect(link).toHaveAttribute("href", "/");
    expect(screen.queryByText(/above/)).not.toBeInTheDocument();
  });

  it("shows a loading skeleton while the list loads", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => undefined)),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <RunHistory />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Loading run history…");
  });
});
