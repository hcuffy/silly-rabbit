import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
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
    charter: "smoke check: staging",
    mode: "smoke",
    targetBaseUrl: "https://dev.example",
    status: "COMPLETED",
    startedAt: "2026-01-01T00:00:00.000Z",
    stepsUsed: 2,
    llmCallsUsed: 0,
    costUsd: 0,
    testRun: null,
    findings: [],
    ...overrides,
  };
}

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function stubFetch(detail: Record<string, unknown>) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.includes("/findings/stats")) {
      return Promise.resolve(jsonResponse({ newCount: 0, suppressedCount: 0, agree: 0, disagree: 0 }));
    }
    if (init?.method === "POST") {
      return Promise.resolve(jsonResponse({ cancelled: true }));
    }
    if (init?.method === "DELETE") {
      return Promise.resolve(jsonResponse({ deletedFindings: 0, deletedTestRun: false }));
    }
    return Promise.resolve(jsonResponse(detail));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("RunDetail — live run UI", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("shows the mode and auth-outcome badges and the step timeline, and parses ISO dates inside them", async () => {
    stubFetch(
      makeRunDetail({
        authOutcome: { loginStatus: "authenticated", method: "storage_state", checkedAt: "2026-01-01T00:00:01.000Z" },
        steps: [
          {
            index: 0,
            url: "https://dev.example/",
            title: "Home",
            observedAt: "2026-01-01T00:00:02.000Z",
            consoleErrorCount: 0,
            httpErrorCount: 0,
          },
          { index: 1, url: "https://dev.example/locations", observedAt: "2026-01-01T00:00:03.000Z", consoleErrorCount: 2, httpErrorCount: 1 },
        ],
      }),
    );
    renderWithClient(<RunDetail runId={RUN_ID} />);

    expect(await screen.findByTestId("mode-badge")).toHaveTextContent("Mode: Smoke");
    expect(screen.getByTestId("auth-outcome-badge")).toHaveTextContent("Login: authenticated · saved login");

    await openRunTab("Replay");

    const items = within(screen.getByRole("region", { name: "Step timeline" })).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Home");
    expect(items[1]).toHaveTextContent("2 console errors · 1 HTTP error");
  });

  it("a RUNNING run shows a live pending row and a Stop run button that POSTs the cancel endpoint", async () => {
    const fetchMock = stubFetch(makeRunDetail({ status: "RUNNING", steps: [] }));
    const user = userEvent.setup();
    renderWithClient(<RunDetail runId={RUN_ID} />);

    expect(await screen.findByText("Exploring the next page…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete run" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Stop run" }));

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url, init]) => url.endsWith(`/runs/${RUN_ID}/cancel`) && init?.method === "POST")).toBe(true),
    );
    expect(fetchMock.mock.calls.some(([url]) => url.includes("/explorer/runs/") && url.endsWith("/cancel"))).toBe(false);
  });

  it("an explorer run is cancelled through the explorer endpoint and has no step timeline", async () => {
    const fetchMock = stubFetch(makeRunDetail({ status: "RUNNING", charter: 'explorer: locations — "the list"', steps: undefined }));
    const user = userEvent.setup();
    renderWithClient(<RunDetail runId={RUN_ID} />);

    await user.click(await screen.findByRole("button", { name: "Stop run" }));

    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url.endsWith(`/explorer/runs/${RUN_ID}/cancel`))).toBe(true));
    expect(screen.queryByRole("region", { name: "Step timeline" })).not.toBeInTheDocument();
  });

  it("a finished run shows Delete run; declining the confirmation sends nothing, accepting DELETEs and calls onDeleted", async () => {
    const fetchMock = stubFetch(makeRunDetail());
    const onDeleted = vi.fn();
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderWithClient(<RunDetail runId={RUN_ID} onDeleted={onDeleted} />);

    const deleteButton = await screen.findByRole("button", { name: "Delete run" });
    expect(screen.queryByRole("button", { name: "Stop run" })).not.toBeInTheDocument();

    await user.click(deleteButton);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    expect(onDeleted).not.toHaveBeenCalled();

    await user.click(deleteButton);
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls.some(([url, init]) => url.endsWith(`/runs/${RUN_ID}`) && init?.method === "DELETE")).toBe(true);
    expect(confirmSpy).toHaveBeenCalledTimes(2);
  });

  it("embeds a controls video player pointing at the run's video route only when the run has a video", async () => {
    stubFetch(makeRunDetail({ hasVideo: true, steps: [] }));
    const { unmount } = renderWithClient(<RunDetail runId={RUN_ID} />);

    await openRunTab("Replay");

    const player = await screen.findByLabelText("Run video");
    const video = player.querySelector("video");
    expect(video).toHaveAttribute("controls");
    expect(video?.getAttribute("src")).toMatch(new RegExp(`/runs/${RUN_ID}/video$`));
    unmount();

    stubFetch(makeRunDetail({ steps: [] }));
    renderWithClient(<RunDetail runId={RUN_ID} />);
    await openRunTab("Replay");

    await screen.findByRole("region", { name: "Step timeline" });
    expect(screen.queryByLabelText("Run video")).not.toBeInTheDocument();
  });
});
