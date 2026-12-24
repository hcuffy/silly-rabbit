import { describe, expect, it } from "vitest";
import { ProvidersStatusSchema, RoutingPreferenceSchema, sumUsageTokens } from "../llmRouting.js";

describe("llmRouting schemas", () => {
  it("accepts auto and every provider id as a routing preference", () => {
    for (const preference of ["auto", "anthropic", "openai", "xai", "claude-cli"]) {
      expect(RoutingPreferenceSchema.safeParse(preference).success).toBe(true);
    }
    expect(RoutingPreferenceSchema.safeParse("gemini").success).toBe(false);
  });

  it("parses a providers status payload that carries no secret fields", () => {
    const parsed = ProvidersStatusSchema.parse({
      providers: [
        { id: "anthropic", configured: true, models: [{ tier: "fast", model: "claude-haiku-4-5", supportsVision: true, supportsVideo: false }] },
      ],
      configuredProviderIds: ["anthropic"],
      availableTiers: ["fast"],
      recommendedDefault: { providerId: "anthropic", model: "claude-haiku-4-5", tier: "fast" },
      videoJudgeReady: false,
    });
    expect(Object.keys(parsed.providers[0] ?? {}).sort()).toEqual(["configured", "id", "models"]);
  });

  it("sums token totals across usage entries", () => {
    const entries = [
      { providerId: "anthropic", model: "a", calls: 1, inputTokens: 10, outputTokens: 2, costUsd: 0 },
      { providerId: "openai", model: "b", calls: 1, inputTokens: 5, outputTokens: 7, costUsd: 0 },
    ] as const;
    expect(sumUsageTokens(entries)).toEqual({ totalInputTokens: 15, totalOutputTokens: 9 });
  });
});
