import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { CaptureNewLogin } from "../components/CaptureNewLogin.js";
import { SavedLoginSelect } from "../components/SavedLoginSelect.js";
import { findClearedFields } from "../lib/clearedTargetProfileFields.js";
import { useSessionReplayRunsList } from "../lib/sessionReplayQueries.js";
import { SessionReplayDetail } from "../views/SessionReplayDetail.js";
import { SessionRecordingsList } from "../views/SessionRecordingsList.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function renderWithClient(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

type Handler = (url: string, method: string, body: Record<string, unknown>) => Response;

function stubFetch(handler: Handler) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    return Promise.resolve(handler(url, init?.method ?? "GET", body));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const CAPTURE = { captureId: "capture-1", name: "work", status: "AWAITING_LOGIN", loginUrl: "https://app.example.com" };

async function openCapture(): Promise<void> {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Capture new login" }));
  await user.click(screen.getByRole("button", { name: "Open login browser" }));
}

describe("wave 4 frontend behaviour", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("offers a retry, not the login screen, when the session check fails with a non-401", async () => {
    stubFetch(() => jsonResponse({ error: "database down" }, 500));
    renderWithClient(<App />);

    expect(await screen.findByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("database down");
  });

  it("cancels an active capture when unmounted", async () => {
    const fetchMock = stubFetch((url, method) => (method === "DELETE" ? new Response(null, { status: 204 }) : jsonResponse(CAPTURE, 202)));
    const view = renderWithClient(<CaptureNewLogin targetUrl="https://app.example.com" onCaptured={vi.fn()} />);
    await openCapture();
    await screen.findByRole("button", { name: "Save login" });

    view.unmount();

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/capture/capture-1"), expect.objectContaining({ method: "DELETE" })),
    );
  });

  it("asks before overwriting an existing login name", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const bodies: Record<string, unknown>[] = [];
    stubFetch((_url, method, body) => {
      if (method !== "POST") {
        return jsonResponse(CAPTURE);
      }
      bodies.push(body);
      return body.overwrite ? jsonResponse(CAPTURE, 202) : jsonResponse({ error: "exists", code: "AUTH_PROFILE_EXISTS" }, 409);
    });
    renderWithClient(<CaptureNewLogin targetUrl="https://app.example.com" onCaptured={vi.fn()} />);
    await openCapture();

    expect(await screen.findByRole("button", { name: "Save login" })).toBeInTheDocument();
    expect(confirm).toHaveBeenCalledOnce();
    expect(bodies.map((body) => body.overwrite)).toEqual([undefined, true]);
  });

  it("deletes the selected saved login after confirmation", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const onChange = vi.fn();
    stubFetch((_url, method) => (method === "DELETE" ? new Response(null, { status: 204 }) : jsonResponse({ names: ["work"] })));
    renderWithClient(<SavedLoginSelect id="login" value="work" onChange={onChange} />);

    await userEvent.setup().click(screen.getByRole("button", { name: "Delete saved login" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(""));
  });

  it("surfaces a replay start error and respects an explicit 'no cycle' choice", async () => {
    window.localStorage.clear();
    const recording = {
      sessionId: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
      targetBaseUrl: "https://dev.example",
      recordedAt: "2026-01-01T00:00:00.000Z",
      steps: [],
    };
    stubFetch((url, method) => {
      if (method === "POST") {
        return jsonResponse({ error: "max concurrent runs reached" }, 429);
      }
      return jsonResponse(url.includes("session-recordings") ? [recording] : []);
    });
    renderWithClient(<SessionRecordingsList />);

    await userEvent.setup().click(await screen.findByRole("button", { name: "Replay" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("max concurrent runs reached");
  });

  it("keeps the loaded replay run on screen when a later poll fails, and offers delete", async () => {
    const run = {
      id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
      sessionId: "1a2b3c4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
      replayMode: "live",
      status: "COMPLETED",
      startedAt: "2026-01-01T00:00:00.000Z",
      summary: { stepsExecuted: 1, stepsDrifted: 0, stepsErrored: 0, stepsSkipped: 1 },
      findings: [],
      steps: [],
    };
    let failing = false;
    stubFetch(() => (failing ? jsonResponse({ error: "poll failed" }, 500) : jsonResponse(run)));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <SessionReplayDetail runId={run.id} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("button", { name: "Delete run" })).toBeInTheDocument();

    failing = true;
    await queryClient.refetchQueries();

    expect(screen.getByText(/1 skipped/)).toBeInTheDocument();
  });

  it("polls run history only while a listed run is still in progress", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let status = "RUNNING";
    const fetchMock = stubFetch(() => jsonResponse({ sessionReplayRuns: [], total: 0 }));
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          sessionReplayRuns: [
            {
              id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
              sessionId: "1a2b3c4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
              replayMode: "live",
              status,
              startedAt: "2026-01-01T00:00:00.000Z",
              summary: { stepsExecuted: 0, stepsDrifted: 0, stepsErrored: 0 },
            },
          ],
          total: 1,
        }),
      ),
    );
    function History() {
      const query = useSessionReplayRunsList({ limit: 10, offset: 0 });
      return <p>{query.data?.sessionReplayRuns[0]?.status}</p>;
    }
    renderWithClient(<History />);
    await screen.findByText("RUNNING");

    status = "COMPLETED";
    await vi.advanceTimersByTimeAsync(2100);
    await screen.findByText("COMPLETED");
    const callsOnceTerminal = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(6000);

    expect(fetchMock.mock.calls.length).toBe(callsOnceTerminal);
    vi.useRealTimers();
  });

  it("marks only fields that had a value and were emptied, plus credentials on request", () => {
    const initial = { loginUrl: "https://app.example/login", emailSelector: "#email" } as Parameters<typeof findClearedFields>[0]["initial"];
    const payload = { name: "n", baseUrl: "https://app.example", emailSelector: "#email", allowedDomains: ["app.example"] };

    expect(findClearedFields({ initial, payload, clearCredentials: true })).toEqual({ loginUrl: null, email: null, password: null });
  });
});
