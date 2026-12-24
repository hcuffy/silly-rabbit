import type { ProvidersStatus } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { describeProviderReadiness } from "../providerReadiness.js";

const CATALOG: ProvidersStatus["providers"] = [
  { id: "anthropic", configured: false, models: [{ tier: "fast", model: "claude-haiku-4-5", supportsVision: true, supportsVideo: false }] },
  { id: "openai", configured: false, models: [{ tier: "judge", model: "gpt-6.3-astra", supportsVision: true, supportsVideo: true }] },
  { id: "xai", configured: false, models: [] },
  { id: "claude-cli", configured: false, models: [] },
];

function status(overrides: Partial<ProvidersStatus>): ProvidersStatus {
  return { providers: CATALOG, configuredProviderIds: [], availableTiers: [], recommendedDefault: null, videoJudgeReady: false, ...overrides };
}

describe("describeProviderReadiness", () => {
  it("reports ready with the cheapest model in the headline", () => {
    const readiness = describeProviderReadiness(
      status({ configuredProviderIds: ["claude-cli"], recommendedDefault: { providerId: "claude-cli", model: "claude-cli:haiku", tier: "fast" } }),
    );
    expect(readiness.anyProviderReady).toBe(true);
    expect(readiness.headline).toBe("Ready · cheapest model: claude-cli:haiku");
  });

  it("names the env vars for a missing Claude login and missing API keys, and never the credential files", () => {
    const rows = describeProviderReadiness(status({})).rows;
    const hints = rows.flatMap((row) => (row.fixHint ? [row.fixHint] : []));
    expect(hints).toEqual([
      'Set CLAUDE_CLI_ENABLED=true in .env and run "claude auth login" to use your local Claude login.',
      "Or set ANTHROPIC_API_KEY, OPENAI_API_KEY, XAI_API_KEY in .env.",
    ]);
  });

  it("derives the video-judge fix from the provider whose models actually support video, only once something else is ready", () => {
    const readyWithoutVideo = describeProviderReadiness(status({ configuredProviderIds: ["anthropic"] }));
    expect(readyWithoutVideo.rows.find((row) => row.label === "Video judge")?.fixHint).toBe("Set OPENAI_API_KEY in .env to judge recorded video.");

    const nothingReady = describeProviderReadiness(status({}));
    expect(nothingReady.rows.find((row) => row.label === "Video judge")?.fixHint).toBeUndefined();

    const videoReady = describeProviderReadiness(status({ configuredProviderIds: ["openai"], videoJudgeReady: true }));
    expect(videoReady.rows.find((row) => row.label === "Video judge")).toMatchObject({ value: "Ready", ready: true });
  });

  it("lists configured API providers by name", () => {
    const readiness = describeProviderReadiness(status({ configuredProviderIds: ["anthropic", "xai"] }));
    expect(readiness.rows.find((row) => row.label === "API keys")?.value).toBe("Anthropic, xAI");
  });
});
