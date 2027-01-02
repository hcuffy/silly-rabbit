import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunDetail } from "../RunDetail.js";

const RUN_ID = "3f0b6c44-0e62-4a43-a3a2-6b9d0a0a1c11";

function makeStep(index: number, extra: Record<string, unknown> = {}) {
  return {
    index,
    url: `https://dev.example/page-${index}`,
    observedAt: "2026-01-01T00:00:00.000Z",
    consoleErrorCount: 0,
    httpErrorCount: 0,
    ...extra,
  };
}

const DEBUGGABLE_RUN = {
  id: RUN_ID,
  charter: "check /checkout",
  mode: "charter",
  targetBaseUrl: "https://dev.example",
  status: "COMPLETED",
  startedAt: "2026-01-01T00:00:00.000Z",
  stepsUsed: 3,
  llmCallsUsed: 0,
  costUsd: 0,
  testRun: null,
  hasVideo: true,
  hasTrace: true,
  steps: [makeStep(0), makeStep(1, { videoOffsetMs: 42_000 }), makeStep(2, { flaky: true })],
  findings: [
    {
      id: "11111111-1111-4111-8111-111111111111",
      runId: RUN_ID,
      screenId: "screen-1",
      stepIndex: 1,
      type: "CONSOLE_ERROR",
      evidence: { consoleMessages: ["boom"] },
      dedupKey: "dedup-1",
      status: "NEW",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
};

function renderRun(run: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(run), { status: 200, headers: { "content-type": "application/json" } }))),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RunDetail runId={RUN_ID} />
    </QueryClientProvider>,
  );
}

describe("RunDetail debugging aids", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("summarises passed, failed and flaky pages", async () => {
    renderRun(DEBUGGABLE_RUN);

    const banner = await screen.findByRole("region", { name: "Run result" });

    expect(banner).toHaveTextContent("Failed");
    expect(banner).toHaveTextContent("1 passed · 1 failed · 1 flaky");
  });

  it("offers the video, the trace download and the command that opens it", async () => {
    renderRun(DEBUGGABLE_RUN);

    expect(await screen.findByRole("link", { name: "Open video" })).toHaveAttribute("href", expect.stringContaining(`/runs/${RUN_ID}/video`));
    expect(screen.getByRole("link", { name: "Download trace.zip" })).toHaveAttribute("href", expect.stringContaining(`/runs/${RUN_ID}/trace`));
    expect(screen.getByText(`npx playwright show-trace trace-${RUN_ID}.zip`)).toBeInTheDocument();
  });

  it("jumps from a finding to its moment in the video", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
    const { container } = renderRun(DEBUGGABLE_RUN);

    await userEvent.click(await screen.findByRole("button", { name: "Jump to video 0:42" }));
    const video = container.querySelector("video");
    video?.dispatchEvent(new Event("loadedmetadata"));

    expect(video?.currentTime).toBe(42);
  });
});
