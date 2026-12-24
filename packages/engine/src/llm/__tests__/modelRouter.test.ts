import { describe, expect, it } from "vitest";
import { MODEL_CATALOG, catalogPricingTable } from "../modelCatalog.js";
import { createModelRouter, tierForRequest } from "../modelRouter.js";

describe("model catalog", () => {
  it("prices every catalog model, with non-negative finite prices", () => {
    const pricing = catalogPricingTable();
    for (const entry of MODEL_CATALOG) {
      expect(pricing[entry.model]?.inputPerMTok).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(pricing[entry.model]?.outputPerMTok)).toBe(true);
    }
  });

  it("has unique model ids so a model id identifies exactly one provider", () => {
    expect(new Set(MODEL_CATALOG.map((entry) => entry.model)).size).toBe(MODEL_CATALOG.length);
  });
});

describe("tierForRequest", () => {
  it("uses the fast tier for routine navigation", () => {
    expect(tierForRequest({ purpose: "navigation" })).toBe("fast");
    expect(tierForRequest({ purpose: "navigation", consecutiveFailures: 1 })).toBe("fast");
  });

  it("escalates after two consecutive failures and again after four", () => {
    expect(tierForRequest({ purpose: "navigation", consecutiveFailures: 2 })).toBe("standard");
    expect(tierForRequest({ purpose: "navigation", consecutiveFailures: 4 })).toBe("judge");
  });

  it("uses the standard tier for final judgment regardless of failures", () => {
    expect(tierForRequest({ purpose: "judgment" })).toBe("standard");
  });
});

describe("createModelRouter (cheapest-first)", () => {
  it("returns no selection when no provider is configured", () => {
    const router = createModelRouter([]);
    expect(router.select({ purpose: "navigation" })).toBeUndefined();
    expect(router.availableTiers()).toEqual([]);
  });

  it("picks the cheapest fast model across configured providers", () => {
    const router = createModelRouter(["anthropic", "openai", "xai"]);
    expect(router.select({ purpose: "navigation" })).toEqual({ providerId: "xai", model: "grok-4-fast", tier: "fast" });
  });

  it("prefers the free claude-cli provider when it is configured", () => {
    const router = createModelRouter(["anthropic", "claude-cli"]);
    expect(router.select({ purpose: "navigation" })?.providerId).toBe("claude-cli");
  });

  it("escalates to a higher tier when stuck", () => {
    const router = createModelRouter(["anthropic"]);
    expect(router.select({ purpose: "navigation", consecutiveFailures: 0 })?.model).toBe("claude-haiku-4-5");
    expect(router.select({ purpose: "navigation", consecutiveFailures: 2 })?.model).toBe("claude-sonnet-4-6");
    expect(router.select({ purpose: "navigation", consecutiveFailures: 4 })?.model).toBe("claude-opus-4-8");
  });

  it("resolves the judge tier to a genuine judge-tier model before a cheaper lower-tier fallback", () => {
    const router = createModelRouter(["anthropic", "xai"]);
    expect(router.selectForTier("judge")).toEqual({ providerId: "anthropic", model: "claude-opus-4-8", tier: "judge" });
    expect(router.select({ purpose: "navigation", consecutiveFailures: 4 })?.model).toBe("claude-opus-4-8");
  });

  it("falls back to a lower tier only when no configured provider has a genuine match", () => {
    const router = createModelRouter(["xai"]);
    expect(router.selectForTier("judge")).toEqual({ providerId: "xai", model: "grok-4", tier: "standard" });
  });

  it("restricts selection to the preferred provider", () => {
    const router = createModelRouter(["anthropic", "openai"], "openai");
    expect(router.select({ purpose: "navigation" })?.providerId).toBe("openai");
    expect(router.configuredProviderIds).toEqual(["openai"]);
  });

  it("returns nothing when the preferred provider is not configured", () => {
    expect(createModelRouter(["anthropic"], "xai").select({ purpose: "navigation" })).toBeUndefined();
  });

  it("falls back to a provider's best tier when it has nothing at the requested tier", () => {
    const router = createModelRouter(["xai"]);
    expect(router.selectForTier("judge")?.model).toBe("grok-4");
  });

  it("filters out models without vision when vision is required", () => {
    const router = createModelRouter(["claude-cli", "anthropic"]);
    expect(router.select({ purpose: "navigation", requiresVision: true })?.providerId).toBe("anthropic");
    expect(createModelRouter(["claude-cli"]).select({ purpose: "navigation", requiresVision: true })).toBeUndefined();
  });

  it("is deterministic for identical inputs", () => {
    const first = createModelRouter(["openai", "anthropic", "xai"]).select({ purpose: "judgment" });
    const second = createModelRouter(["xai", "anthropic", "openai"]).select({ purpose: "judgment" });
    expect(first).toEqual(second);
  });

  it("exposes the judge-capable astra model through the openai provider", () => {
    expect(createModelRouter(["openai"]).selectForTier("judge")).toEqual({ providerId: "openai", model: "gpt-6.3-astra", tier: "judge" });
  });
});
