import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuickLaunchPanel } from "../QuickLaunchPanel.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function renderPanel(onCreated = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <QuickLaunchPanel onCreated={onCreated} />
    </QueryClientProvider>,
  );
  return onCreated;
}

const READY_STATUS = {
  providers: [
    { id: "anthropic", configured: true, models: [{ tier: "fast", model: "claude-haiku-4-5", supportsVision: true, supportsVideo: false }] },
    { id: "openai", configured: true, models: [{ tier: "judge", model: "gpt-6.3-astra", supportsVision: true, supportsVideo: true }] },
    { id: "xai", configured: false, models: [] },
    { id: "claude-cli", configured: true, models: [{ tier: "fast", model: "claude-cli:haiku", supportsVision: false, supportsVideo: false }] },
  ],
  configuredProviderIds: ["anthropic", "openai", "claude-cli"],
  availableTiers: ["fast", "standard", "judge"],
  recommendedDefault: { providerId: "claude-cli", model: "claude-cli:haiku", tier: "fast" },
  videoJudgeReady: true,
};

const EMPTY_STATUS = {
  providers: [],
  configuredProviderIds: [],
  availableTiers: [],
  recommendedDefault: null,
  videoJudgeReady: false,
};

function stubFetch(options: { status?: unknown; authProfiles?: string[]; runResponse?: Response } = {}) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith("/providers/status")) {
      return Promise.resolve(jsonResponse(options.status ?? READY_STATUS));
    }
    if (url.endsWith("/auth-profiles")) {
      return Promise.resolve(jsonResponse({ names: options.authProfiles ?? [] }));
    }
    if (url.endsWith("/runs") && init?.method === "POST") {
      return Promise.resolve(options.runResponse ?? jsonResponse({ runId: "run-1", status: "PENDING" }, 202));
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

describe("QuickLaunchPanel", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows compact provider status pills without any key material", async () => {
    stubFetch();
    renderPanel();

    const pills = await screen.findByRole("list", { name: "Provider status" });
    expect(within(pills).getByText("Claude Login: Ready")).toBeInTheDocument();
    expect(within(pills).getByText("API keys: Anthropic, OpenAI")).toBeInTheDocument();
    expect(within(pills).getByText("Cheapest default: claude-cli:haiku")).toBeInTheDocument();
    expect(within(pills).getByText("Video judge: Ready")).toBeInTheDocument();
  });

  it("says plainly when nothing is configured", async () => {
    stubFetch({ status: EMPTY_STATUS });
    renderPanel();

    const pills = await screen.findByRole("list", { name: "Provider status" });
    expect(within(pills).getByText("Claude Login: Not enabled")).toBeInTheDocument();
    expect(within(pills).getByText("API keys: None")).toBeInTheDocument();
    expect(within(pills).getByText("Video judge: Unavailable")).toBeInTheDocument();
  });

  it("defaults to all four pillars and Auto routing", () => {
    stubFetch();
    renderPanel();

    for (const label of ["UI/UX", "Security", "Features", "Performance"]) {
      expect(screen.getByRole("checkbox", { name: label })).toBeChecked();
    }
    expect(screen.getByLabelText("AI provider")).toHaveValue("auto");
  });

  it("requires a URL with an inline alert and does not call the server", async () => {
    const fetchMock = stubFetch();
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "Run Audit" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Target URL is required.");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("rejects a non-http(s) URL", async () => {
    stubFetch();
    renderPanel();
    await userEvent.type(screen.getByLabelText(/Target URL/), "ftp://files.example.com");
    await userEvent.click(screen.getByRole("button", { name: "Run Audit" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Only http:// and https:// URLs can be tested.");
  });

  it("requires at least one pillar", async () => {
    stubFetch();
    renderPanel();
    await userEvent.type(screen.getByLabelText(/Target URL/), "https://app.example.com");
    for (const label of ["UI/UX", "Security", "Features", "Performance"]) {
      await userEvent.click(screen.getByRole("checkbox", { name: label }));
    }
    await userEvent.click(screen.getByRole("button", { name: "Run Audit" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Pick at least one pillar.");
  });

  it("launches an agent run for the goal with every pillar and navigates to the new run", async () => {
    const fetchMock = stubFetch();
    const onCreated = renderPanel();
    await userEvent.type(screen.getByLabelText(/Target URL/), "https://app.example.com");
    await userEvent.type(screen.getByLabelText(/Test goal/), "Add an item to the cart");
    await userEvent.click(screen.getByRole("button", { name: "Run Audit" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("run-1"));
    expect(postedBody(fetchMock)).toEqual({
      mode: "agent",
      charter: "Add an item to the cart",
      targetBaseUrl: "https://app.example.com",
      pillars: ["uiux", "security", "features", "performance"],
      recordVideo: true,
    });
  });

  it("launches a smoke audit mapped to the chosen pillars when Features is off", async () => {
    const fetchMock = stubFetch();
    renderPanel();
    await userEvent.type(screen.getByLabelText(/Target URL/), "https://app.example.com");
    await userEvent.click(screen.getByRole("checkbox", { name: "Features" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "UI/UX" }));
    expect(screen.getByLabelText(/Test goal/)).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Run Audit" }));

    await waitFor(() => expect(postedBody(fetchMock).mode).toBe("smoke"));
    expect(postedBody(fetchMock)).toEqual({
      mode: "smoke",
      targetBaseUrl: "https://app.example.com",
      pillars: ["security", "performance"],
      recordVideo: false,
    });
  });

  it("offers saved logins by name only, and sends the chosen one", async () => {
    const fetchMock = stubFetch({ authProfiles: ["work-login", "staging.admin"] });
    renderPanel();
    const select = await screen.findByLabelText("Saved login");
    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["— no saved login —", "work-login", "staging.admin"]);

    await userEvent.type(screen.getByLabelText(/Target URL/), "https://app.example.com");
    await userEvent.selectOptions(select, "work-login");
    await userEvent.click(screen.getByRole("button", { name: "Run Audit" }));

    await waitFor(() => expect(postedBody(fetchMock).authProfile).toBe("work-login"));
  });

  it("hides the saved login picker when no profiles exist", async () => {
    stubFetch({ authProfiles: [] });
    renderPanel();
    await screen.findByRole("list", { name: "Provider status" });
    expect(screen.queryByLabelText("Saved login")).not.toBeInTheDocument();
  });

  it("surfaces a server rejection such as a disallowed domain", async () => {
    stubFetch({ runResponse: jsonResponse({ error: "host not-allowed.example.org is not on the allowlist" }, 400) });
    renderPanel();
    await userEvent.type(screen.getByLabelText(/Target URL/), "https://not-allowed.example.org");
    await userEvent.click(screen.getByRole("button", { name: "Run Audit" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("not-allowed.example.org is not on the allowlist");
  });
});
