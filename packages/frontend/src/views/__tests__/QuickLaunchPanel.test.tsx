import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuickLaunchPanel } from "../QuickLaunchPanel.js";
import { openAdvanced } from "./openAdvanced.js";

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

  it("collapses a ready provider setup into one status bar, with the detail pills behind a toggle and no key material", async () => {
    stubFetch();
    renderPanel();

    const card = await screen.findByRole("region", { name: "Provider readiness" });
    expect(await within(card).findByText("Ready · cheapest model: claude-cli:haiku")).toBeInTheDocument();
    expect(within(card).queryByRole("list", { name: "Provider status" })).not.toBeInTheDocument();

    await userEvent.click(within(card).getByRole("button", { name: "Details" }));

    const pills = within(card).getByRole("list", { name: "Provider status" });
    expect(within(pills).getByText("Claude Login: Ready")).toBeInTheDocument();
    expect(within(pills).getByText("API keys: Anthropic, OpenAI")).toBeInTheDocument();
    expect(within(pills).getByText("Video judge: Ready")).toBeInTheDocument();
  });

  it("says plainly what to set when nothing is configured, without hiding it behind a toggle", async () => {
    stubFetch({ status: EMPTY_STATUS });
    renderPanel();

    const card = await screen.findByRole("region", { name: "Provider readiness" });
    expect(await within(card).findByText(/No AI provider ready/)).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Details" })).not.toBeInTheDocument();
    const pills = within(card).getByRole("list", { name: "Provider status" });
    expect(within(pills).getByText("Claude Login: Not enabled")).toBeInTheDocument();
    expect(within(pills).getByText("API keys: None")).toBeInTheDocument();
    expect(within(card).getByText(/CLAUDE_CLI_ENABLED=true/)).toBeInTheDocument();
    expect(within(card).getByText(/ANTHROPIC_API_KEY, OPENAI_API_KEY, XAI_API_KEY/)).toBeInTheDocument();
  });

  it("is a hero card: auto-focuses the URL field and offers one Start audit action", () => {
    stubFetch();
    renderPanel();

    expect(screen.getByLabelText(/Target URL/)).toHaveFocus();
    expect(screen.getByRole("heading", { name: "Audit any URL" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start audit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Run Audit" })).not.toBeInTheDocument();
  });

  it("summarizes what will run under the URL field and keeps it in step with the choices", async () => {
    stubFetch();
    renderPanel();
    openAdvanced();

    const summary = await screen.findByText(
      /Smoke audit · UI\/UX, Security, Features, Performance · provider: Auto \(cheapest first\), starting on claude-cli:haiku/,
    );

    await userEvent.type(screen.getByLabelText(/Test goal/), "Add an item to the cart");
    expect(summary).toHaveTextContent(/^Agent run toward your goal/);

    await userEvent.click(screen.getByRole("checkbox", { name: "Security" }));
    await userEvent.selectOptions(screen.getByLabelText("AI provider"), "anthropic");
    expect(summary).toHaveTextContent("Agent run toward your goal · UI/UX, Features, Performance · provider: Anthropic (API key)");
  });

  it("shows a visible one-line description under each pillar instead of a tooltip", () => {
    stubFetch();
    renderPanel();

    expect(screen.getByRole("checkbox", { name: "Security" })).toHaveAccessibleDescription("Passive header, cookie and information-leak checks.");
    expect(screen.getByText("TTFB, FCP, LCP, CLS, slow requests and heavy assets.")).toBeVisible();
  });

  it("disables the Features pillar with an inline reason when no provider is ready, and never sends it", async () => {
    const fetchMock = stubFetch({ status: EMPTY_STATUS });
    renderPanel();
    openAdvanced();

    const features = await screen.findByRole("checkbox", { name: "Features" });
    await waitFor(() => expect(features).toBeDisabled());
    expect(features).not.toBeChecked();
    expect(screen.getByText("Needs Claude login or an API key")).toBeVisible();
    expect(screen.getByLabelText(/Test goal/)).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Security" })).toBeEnabled();

    await userEvent.type(screen.getByLabelText(/Target URL/), "https://app.example.com");
    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));

    await waitFor(() => expect(postedBody(fetchMock).pillars).toEqual(["uiux", "security", "performance"]));
    expect(postedBody(fetchMock).mode).toBe("smoke");
  });

  it("keeps Features enabled when a provider is ready", async () => {
    stubFetch();
    renderPanel();

    await screen.findByText(/Ready · cheapest model/);
    expect(screen.getByRole("checkbox", { name: "Features" })).toBeEnabled();
    expect(screen.queryByText("Needs Claude login or an API key")).not.toBeInTheDocument();
  });

  it("defaults to all four pillars and Auto routing", () => {
    stubFetch();
    renderPanel();
    openAdvanced();

    for (const label of ["UI/UX", "Security", "Features", "Performance"]) {
      expect(screen.getByRole("checkbox", { name: label })).toBeChecked();
    }
    expect(screen.getByLabelText("AI provider")).toHaveValue("auto");
  });

  it("requires a URL with an inline alert and does not call the server", async () => {
    const fetchMock = stubFetch();
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Target URL is required.");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("rejects a non-http(s) URL", async () => {
    stubFetch();
    renderPanel();
    await userEvent.type(screen.getByLabelText(/Target URL/), "ftp://files.example.com");
    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Only http:// and https:// URLs can be tested.");
  });

  it("requires at least one pillar", async () => {
    stubFetch();
    renderPanel();
    await userEvent.type(screen.getByLabelText(/Target URL/), "https://app.example.com");
    for (const label of ["UI/UX", "Security", "Features", "Performance"]) {
      await userEvent.click(screen.getByRole("checkbox", { name: label }));
    }
    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Pick at least one pillar.");
  });

  it("launches an agent run for the goal with every pillar and navigates to the new run", async () => {
    const fetchMock = stubFetch();
    const onCreated = renderPanel();
    openAdvanced();
    await userEvent.type(screen.getByLabelText(/Target URL/), "https://app.example.com");
    await userEvent.type(screen.getByLabelText(/Test goal/), "Add an item to the cart");
    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));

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
    openAdvanced();
    await userEvent.type(screen.getByLabelText(/Target URL/), "https://app.example.com");
    await userEvent.click(screen.getByRole("checkbox", { name: "Features" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "UI/UX" }));
    expect(screen.getByLabelText(/Test goal/)).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));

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
    await screen.findByRole("option", { name: "work-login" });
    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["— no saved login —", "work-login", "staging.admin"]);

    await userEvent.type(screen.getByLabelText(/Target URL/), "https://app.example.com");
    await userEvent.selectOptions(select, "work-login");
    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));

    await waitFor(() => expect(postedBody(fetchMock).authProfile).toBe("work-login"));
  });

  it("always shows the saved login picker, disabled with an explanation when no logins exist", async () => {
    stubFetch({ authProfiles: [] });
    renderPanel();

    const select = await screen.findByLabelText("Saved login");
    await waitFor(() => expect(select).toBeDisabled());
    expect(within(select).getByRole("option", { name: "— no saved logins yet —" })).toBeInTheDocument();
    expect(screen.getByText(/STORAGE_STATE_DIR/)).toBeInTheDocument();
    expect(screen.getByText(/Use Capture new login to sign in once and save it here/)).toBeInTheDocument();
  });

  it("does not repeat the provider readiness notes inside the routing selector", async () => {
    stubFetch({ status: EMPTY_STATUS });
    renderPanel();

    await screen.findByText(/No AI provider ready/);
    expect(screen.queryByText(/No LLM provider is configured on the server/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Routine steps start on/)).not.toBeInTheDocument();
  });

  it("surfaces a server rejection such as a disallowed domain", async () => {
    stubFetch({ runResponse: jsonResponse({ error: "host not-allowed.example.org is not on the allowlist" }, 400) });
    renderPanel();
    await userEvent.type(screen.getByLabelText(/Target URL/), "https://not-allowed.example.org");
    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("not-allowed.example.org is not on the allowlist");
  });
});
