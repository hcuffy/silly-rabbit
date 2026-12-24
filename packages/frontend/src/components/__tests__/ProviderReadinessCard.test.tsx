import type { ProvidersStatus } from "@silly-rabbit/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProviderReadinessCard } from "../ProviderReadinessCard.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function renderCard(response: Response | Promise<Response>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(response)),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ProviderReadinessCard />
    </QueryClientProvider>,
  );
}

const CATALOG_PROVIDERS: ProvidersStatus["providers"] = [
  { id: "anthropic", configured: false, models: [{ tier: "fast", model: "claude-haiku-4-5", supportsVision: true, supportsVideo: false }] },
  { id: "openai", configured: false, models: [{ tier: "judge", model: "gpt-6.3-astra", supportsVision: true, supportsVideo: true }] },
  { id: "xai", configured: false, models: [] },
  { id: "claude-cli", configured: false, models: [] },
];

function statusWith(overrides: Partial<ProvidersStatus>): ProvidersStatus {
  return {
    providers: CATALOG_PROVIDERS,
    configuredProviderIds: [],
    availableTiers: [],
    recommendedDefault: null,
    videoJudgeReady: false,
    ...overrides,
  };
}

describe("ProviderReadinessCard", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("collapses to a single ready bar naming the cheapest model, hiding the pills until Details is toggled", async () => {
    const user = userEvent.setup();
    renderCard(
      jsonResponse(
        statusWith({
          configuredProviderIds: ["anthropic"],
          recommendedDefault: { providerId: "anthropic", model: "claude-haiku-4-5", tier: "fast" },
        }),
      ),
    );

    const card = await screen.findByRole("region", { name: "Provider readiness" });
    expect(await within(card).findByText("Ready · cheapest model: claude-haiku-4-5")).toBeInTheDocument();
    const toggle = within(card).getByRole("button", { name: "Details" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(card).queryByRole("list", { name: "Provider status" })).not.toBeInTheDocument();

    await user.click(toggle);

    expect(within(card).getByRole("button", { name: "Hide details" })).toHaveAttribute("aria-expanded", "true");
    expect(within(card).getByText("API keys: Anthropic")).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Hide details" }));
    expect(within(card).queryByRole("list", { name: "Provider status" })).not.toBeInTheDocument();
  });

  it("when ready, the expanded details still tell the user how to enable what is missing", async () => {
    const user = userEvent.setup();
    renderCard(
      jsonResponse(
        statusWith({
          configuredProviderIds: ["anthropic"],
          recommendedDefault: { providerId: "anthropic", model: "claude-haiku-4-5", tier: "fast" },
        }),
      ),
    );

    await user.click(await screen.findByRole("button", { name: "Details" }));

    expect(screen.getByText("Claude Login: Not enabled")).toBeInTheDocument();
    expect(screen.getByText(/Set CLAUDE_CLI_ENABLED=true in \.env/)).toBeInTheDocument();
    expect(screen.getByText("Video judge: Unavailable")).toBeInTheDocument();
    expect(screen.getByText(/Set OPENAI_API_KEY in \.env to judge recorded video/)).toBeInTheDocument();
  });

  it("shows no video-judge fix when the video judge is ready", async () => {
    const user = userEvent.setup();
    renderCard(
      jsonResponse(
        statusWith({
          configuredProviderIds: ["openai"],
          recommendedDefault: { providerId: "openai", model: "gpt-5-mini", tier: "fast" },
          videoJudgeReady: true,
        }),
      ),
    );

    await user.click(await screen.findByRole("button", { name: "Details" }));

    expect(screen.getByText("Video judge: Ready")).toBeInTheDocument();
    expect(screen.queryByText(/to judge recorded video/)).not.toBeInTheDocument();
  });

  it("with nothing configured, shows an always-visible fix-it hint naming the env vars and no collapse toggle", async () => {
    renderCard(jsonResponse(statusWith({})));

    const card = await screen.findByRole("region", { name: "Provider readiness" });
    expect(await within(card).findByText(/No AI provider ready/)).toBeInTheDocument();
    expect(within(card).queryByRole("button")).not.toBeInTheDocument();
    expect(within(card).getByText("Claude Login: Not enabled")).toBeInTheDocument();
    expect(within(card).getByText("API keys: None")).toBeInTheDocument();
    expect(within(card).getByText(/CLAUDE_CLI_ENABLED=true/)).toBeInTheDocument();
    expect(within(card).getByText(/ANTHROPIC_API_KEY, OPENAI_API_KEY, XAI_API_KEY in \.env/)).toBeInTheDocument();
    expect(within(card).queryByText(/to judge recorded video/)).not.toBeInTheDocument();
  });

  it("never mentions credential files", async () => {
    renderCard(jsonResponse(statusWith({})));

    const card = await screen.findByRole("region", { name: "Provider readiness" });
    await within(card).findByText(/No AI provider ready/);
    expect(card.textContent).not.toMatch(/credential|\.credentials|token file|keychain/i);
  });

  it("falls back to a plain note when the status endpoint fails", async () => {
    renderCard(jsonResponse({ error: "boom" }, 500));

    expect(await screen.findByText(/Provider status is unavailable/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Provider readiness" })).not.toBeInTheDocument();
  });
});
