import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunDetail } from "../RunDetail.js";

const RUN_ID = "3f0b6c44-0e62-4a43-a3a2-6b9d0a0a1c11";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function renderRunDetail(status: string) {
  const detail = {
    id: RUN_ID,
    charter: "smoke check",
    mode: "smoke",
    targetBaseUrl: "https://dev.example",
    status,
    startedAt: "2026-01-01T00:00:00.000Z",
    stepsUsed: 0,
    llmCallsUsed: 0,
    costUsd: 0,
    testRun: null,
    findings: [],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) =>
      Promise.resolve(
        url.includes("/findings/stats") ? jsonResponse({ newCount: 0, suppressedCount: 0, agree: 0, disagree: 0 }) : jsonResponse(detail),
      ),
    ),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RunDetail runId={RUN_ID} />
    </QueryClientProvider>,
  );
}

describe("RunDetail — report export", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["COMPLETED", "RUNNING"])("offers Markdown and JSON export for a %s run", async (status) => {
    renderRunDetail(status);

    expect(await screen.findByRole("button", { name: "Export Markdown" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Export JSON" })).toBeEnabled();
  });
});
