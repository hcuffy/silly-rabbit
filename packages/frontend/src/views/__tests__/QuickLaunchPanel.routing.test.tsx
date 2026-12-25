import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuickLaunchPanel } from "../QuickLaunchPanel.js";
import { openAdvanced } from "./openAdvanced.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const STATUS_WITH_ANTHROPIC_AND_XAI = {
  providers: [
    { id: "anthropic", configured: true, models: [{ tier: "fast", model: "claude-haiku-4-5", supportsVision: true, supportsVideo: false }] },
    { id: "openai", configured: false, models: [] },
    { id: "xai", configured: true, models: [{ tier: "fast", model: "grok-4-fast", supportsVision: true, supportsVideo: false }] },
    { id: "claude-cli", configured: false, models: [] },
  ],
  configuredProviderIds: ["anthropic", "xai"],
  availableTiers: ["fast", "standard"],
  recommendedDefault: { providerId: "xai", model: "grok-4-fast", tier: "fast" },
  videoJudgeReady: false,
};

function stubFetch(status: unknown) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith("/providers/status")) {
      return status instanceof Error ? Promise.reject(status) : Promise.resolve(jsonResponse(status));
    }
    if (url.endsWith("/runs") && init?.method === "POST") {
      return Promise.resolve(jsonResponse({ runId: "run-77", status: "PENDING" }, 202));
    }
    return Promise.resolve(jsonResponse([]));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function postedBody(fetchMock: ReturnType<typeof stubFetch>): Record<string, unknown> {
  const call = fetchMock.mock.calls.find(([url, init]) => url.endsWith("/runs") && init?.method === "POST");
  return JSON.parse(typeof call?.[1]?.body === "string" ? call[1].body : "{}") as Record<string, unknown>;
}

describe("QuickLaunchPanel — AI provider routing selector", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults to Auto (cheapest first) and says which model routine steps start on", async () => {
    stubFetch(STATUS_WITH_ANTHROPIC_AND_XAI);
    renderWithClient(<QuickLaunchPanel onCreated={vi.fn()} />);
    openAdvanced("agent");

    expect(screen.getByLabelText("AI provider")).toHaveValue("auto");
    expect(screen.getByRole("option", { name: "Auto (cheapest first)" })).toBeInTheDocument();
    expect(await screen.findByText(/starting on grok-4-fast/)).toBeInTheDocument();
  });

  it("disables providers the server has not configured and never offers key entry", async () => {
    stubFetch(STATUS_WITH_ANTHROPIC_AND_XAI);
    renderWithClient(<QuickLaunchPanel onCreated={vi.fn()} />);
    openAdvanced("agent");

    expect(await screen.findByRole("option", { name: /OpenAI.*not configured/ })).toBeDisabled();
    expect(screen.getByRole("option", { name: /Claude CLI.*not configured/ })).toBeDisabled();
    expect(screen.getByRole("option", { name: "Anthropic (API key)" })).toBeEnabled();
    expect(screen.queryByLabelText(/api key/i)).not.toBeInTheDocument();
  });

  it("does not send a routing field for the default Auto choice", async () => {
    const fetchMock = stubFetch(STATUS_WITH_ANTHROPIC_AND_XAI);
    const onCreated = vi.fn();
    const user = userEvent.setup();
    renderWithClient(<QuickLaunchPanel onCreated={onCreated} />);
    openAdvanced("agent");

    await user.type(screen.getByLabelText("Charter"), "test the locations flow");
    await user.type(screen.getByLabelText(/^Target URL/), "https://dev.rabbit.example");
    await user.click(screen.getByRole("button", { name: "Start audit" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("run-77"));
    expect(postedBody(fetchMock)).not.toHaveProperty("routing");
  });

  it("POSTs the chosen provider and agent mode with its charter", async () => {
    const fetchMock = stubFetch(STATUS_WITH_ANTHROPIC_AND_XAI);
    const onCreated = vi.fn();
    const user = userEvent.setup();
    renderWithClient(<QuickLaunchPanel onCreated={onCreated} />);
    openAdvanced("agent");

    await screen.findByText(/starting on grok-4-fast/);
    await user.selectOptions(screen.getByLabelText("Run mode"), "agent");
    await user.type(screen.getByLabelText("Charter"), "sign in and open the locations list");
    await user.type(screen.getByLabelText(/^Target URL/), "https://dev.rabbit.example");
    await user.selectOptions(screen.getByLabelText("AI provider"), "anthropic");
    await user.click(screen.getByRole("button", { name: "Start audit" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("run-77"));
    expect(postedBody(fetchMock)).toMatchObject({
      mode: "agent",
      charter: "sign in and open the locations list",
      routing: "anthropic",
      targetBaseUrl: "https://dev.rabbit.example",
    });
  });

  it("requires a charter in agent mode before posting", async () => {
    const fetchMock = stubFetch(STATUS_WITH_ANTHROPIC_AND_XAI);
    const user = userEvent.setup();
    renderWithClient(<QuickLaunchPanel onCreated={vi.fn()} />);
    openAdvanced("agent");

    await user.selectOptions(screen.getByLabelText("Run mode"), "agent");
    await user.type(screen.getByLabelText(/^Target URL/), "https://dev.rabbit.example");
    await user.click(screen.getByRole("button", { name: "Start audit" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Charter is required.");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("warns when no provider is configured and stays usable when the status call fails", async () => {
    stubFetch({ providers: [], configuredProviderIds: [], availableTiers: [], recommendedDefault: null, videoJudgeReady: false });
    const { unmount } = renderWithClient(<QuickLaunchPanel onCreated={vi.fn()} />);
    expect(await screen.findByText(/No AI provider ready/)).toBeInTheDocument();
    unmount();

    stubFetch(new Error("network down"));
    renderWithClient(<QuickLaunchPanel onCreated={vi.fn()} />);
    openAdvanced();
    expect(await screen.findByText(/Provider status is unavailable/)).toBeInTheDocument();
    expect(screen.getByLabelText("AI provider")).toBeEnabled();
  });
});
