import { describe, expect, it } from "vitest";
import type { AnthropicVisionLike } from "../../judge.js";
import { computeCostUsd, resolveModelPricing, UnpricedModelError } from "../../modelPricing.js";
import { catalogPricingTable, MODEL_CATALOG } from "../modelCatalog.js";
import { createLlmRuntime } from "../llmRuntime.js";
import { applyPricingOverrides, InvalidPricingOverridesError, parsePricingOverrides, validatePricingOverrides } from "../pricingOverrides.js";

const ASTRA_OVERRIDE = '{"gpt-6.3-astra":{"inputPerMTok":1,"outputPerMTok":4}}';

const anthropicFactory = (): AnthropicVisionLike => ({
  messages: { create: () => Promise.resolve({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1, output_tokens: 1 } }) },
});

describe("pricing overrides", () => {
  it("parses a valid JSON override for a catalog model", () => {
    expect(parsePricingOverrides(ASTRA_OVERRIDE)).toEqual({ "gpt-6.3-astra": { inputPerMTok: 1, outputPerMTok: 4 } });
  });

  it("treats undefined and blank values as no overrides", () => {
    expect(parsePricingOverrides(undefined)).toEqual({});
    expect(parsePricingOverrides("   ")).toEqual({});
  });

  it("rejects models outside the catalog so an unknown model stays unpriced and fails closed", () => {
    expect(() => parsePricingOverrides('{"mystery-model":{"inputPerMTok":1,"outputPerMTok":1}}')).toThrow(InvalidPricingOverridesError);
    expect(() => parsePricingOverrides('{"mystery-model":{"inputPerMTok":1,"outputPerMTok":1}}')).toThrow(/unknown model.*mystery-model/);
  });

  it.each([
    ["malformed JSON", "{not json"],
    ["a non-object", "[1,2]"],
    ["a negative price", '{"gpt-6.3-astra":{"inputPerMTok":-1,"outputPerMTok":1}}'],
    ["a missing output price", '{"gpt-6.3-astra":{"inputPerMTok":1}}'],
    ["a string price", '{"gpt-6.3-astra":{"inputPerMTok":"1","outputPerMTok":1}}'],
    ["an extra key", '{"gpt-6.3-astra":{"inputPerMTok":1,"outputPerMTok":1,"cached":0}}'],
  ])("rejects %s", (_label, raw) => {
    expect(() => parsePricingOverrides(raw)).toThrow(InvalidPricingOverridesError);
  });

  it("rejects non-finite prices passed programmatically", () => {
    expect(() => validatePricingOverrides({ "gpt-6.3-astra": { inputPerMTok: Number.POSITIVE_INFINITY, outputPerMTok: 1 } })).toThrow(
      InvalidPricingOverridesError,
    );
  });

  it("applies overrides to a copy without mutating the bundled catalog", () => {
    const original = MODEL_CATALOG.find((entry) => entry.model === "gpt-6.3-astra");
    const applied = applyPricingOverrides(MODEL_CATALOG, parsePricingOverrides(ASTRA_OVERRIDE));
    const repriced = applied.find((entry) => entry.model === "gpt-6.3-astra");

    expect(repriced).toMatchObject({ inputPerMTok: 1, outputPerMTok: 4, supportsVideo: true });
    expect(original).toMatchObject({ inputPerMTok: 2.5, outputPerMTok: 15 });
    expect(applied.find((entry) => entry.model === "gpt-5.1")).toEqual(MODEL_CATALOG.find((entry) => entry.model === "gpt-5.1"));
  });

  it("changes the computed cost of the overridden model only", () => {
    const table = catalogPricingTable(applyPricingOverrides(MODEL_CATALOG, parsePricingOverrides(ASTRA_OVERRIDE)));
    const usage = { input_tokens: 1_000_000, output_tokens: 1_000_000 };
    expect(computeCostUsd("gpt-6.3-astra", usage, table)).toBeCloseTo(5, 8);
    expect(computeCostUsd("gpt-5.1", usage, table)).toBeCloseTo(11.25, 8);
  });

  it("keeps unknown models unpriced even when overrides are present", () => {
    const table = catalogPricingTable(applyPricingOverrides(MODEL_CATALOG, parsePricingOverrides(ASTRA_OVERRIDE)));
    expect(() => resolveModelPricing("mystery-model", table)).toThrow(UnpricedModelError);
  });
});

describe("createLlmRuntime pricing overrides", () => {
  it("reprices the routed catalog from MODEL_PRICING_OVERRIDES", async () => {
    const runtime = createLlmRuntime({
      environment: { OPENAI_API_KEY: "sk-openai-secret-openai-key", MODEL_PRICING_OVERRIDES: ASTRA_OVERRIDE },
      anthropicClientFactory: anthropicFactory,
    });
    const routed = await runtime.createRouted("openai");

    expect(routed.pricing["gpt-6.3-astra"]).toEqual({ inputPerMTok: 1, outputPerMTok: 4 });
    expect(routed.pricing["gpt-5.1"]).toEqual({ inputPerMTok: 1.25, outputPerMTok: 10 });
  });

  it("charges the usage ledger at the overridden price", async () => {
    const fetchImplementation = () =>
      Promise.resolve(
        new Response(
          JSON.stringify({ choices: [{ message: { content: "hi" } }], usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 } }),
        ),
      );
    const runtime = createLlmRuntime({
      environment: { OPENAI_API_KEY: "sk-openai-secret-openai-key", MODEL_PRICING_OVERRIDES: ASTRA_OVERRIDE },
      anthropicClientFactory: anthropicFactory,
      fetchImplementation,
    });
    const routed = await runtime.createRouted("openai");
    await routed.clientFactory().messages.create({ model: "gpt-6.3-astra", max_tokens: 10, messages: [{ role: "user", content: "x" }] });

    expect(routed.usageSummary().entries[0]?.costUsd).toBeCloseTo(5, 8);
  });

  it("lets the explicit option take precedence over the environment variable", async () => {
    const runtime = createLlmRuntime({
      environment: { OPENAI_API_KEY: "sk-openai-secret-openai-key", MODEL_PRICING_OVERRIDES: ASTRA_OVERRIDE },
      anthropicClientFactory: anthropicFactory,
      pricingOverrides: { "gpt-6.3-astra": { inputPerMTok: 7, outputPerMTok: 8 } },
    });
    expect((await runtime.createRouted("openai")).pricing["gpt-6.3-astra"]).toEqual({ inputPerMTok: 7, outputPerMTok: 8 });
  });

  it("fails fast at construction on an invalid or unknown-model override instead of silently ignoring it", () => {
    expect(() => createLlmRuntime({ environment: { MODEL_PRICING_OVERRIDES: "{oops" }, anthropicClientFactory: anthropicFactory })).toThrow(
      InvalidPricingOverridesError,
    );
    expect(() =>
      createLlmRuntime({
        environment: { MODEL_PRICING_OVERRIDES: '{"mystery":{"inputPerMTok":1,"outputPerMTok":1}}' },
        anthropicClientFactory: anthropicFactory,
      }),
    ).toThrow(/unknown model/);
  });

  it("changes the cheapest-first pick when an override makes a pricier model cheaper", async () => {
    const baseline = await createLlmRuntime({
      environment: { OPENAI_API_KEY: "sk-openai-secret-openai-key" },
      anthropicClientFactory: anthropicFactory,
    }).createRouted("openai");
    const repriced = await createLlmRuntime({
      environment: {
        OPENAI_API_KEY: "sk-openai-secret-openai-key",
        MODEL_PRICING_OVERRIDES: '{"gpt-6.3-astra":{"inputPerMTok":0.01,"outputPerMTok":0.01}}',
      },
      anthropicClientFactory: anthropicFactory,
    }).createRouted("openai");

    expect(baseline.router.selectForTier("judge")?.model).toBe("gpt-6.3-astra");
    expect(repriced.router.selectForTier("judge")?.model).toBe("gpt-6.3-astra");
    expect(repriced.pricing["gpt-6.3-astra"]?.inputPerMTok).toBeLessThan(baseline.pricing["gpt-6.3-astra"]?.inputPerMTok ?? 0);
  });
});
