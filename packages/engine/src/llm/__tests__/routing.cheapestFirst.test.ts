import { PROVIDER_IDS, type ModelTier, type ProviderId } from "@silly-rabbit/shared";
import { describe, expect, it, vi } from "vitest";
import { BudgetExhaustedError, BudgetTracker, type BudgetCaps } from "../../budget.js";
import { createBudgetedClientFactory } from "../../budgetedClient.js";
import { UnpricedModelError, type AnthropicMediaLike } from "../../judge.js";
import { createLlmRuntime, type RoutedLlm } from "../llmRuntime.js";
import { catalogPricingTable, type CatalogEntry } from "../modelCatalog.js";
import { createModelRouter } from "../modelRouter.js";
import { ProviderRequestError, ProviderUnavailableError } from "../providerErrors.js";
import { createRoutedClient, type ProviderClients } from "../routedClient.js";
import { UsageLedger } from "../usageLedger.js";

interface Price {
  inputPerMTok: number;
  outputPerMTok: number;
  supportsVision?: boolean;
}

function entry(providerId: ProviderId, tier: ModelTier, price: Price): CatalogEntry {
  return { providerId, model: `${providerId}-${tier}`, tier, supportsVision: true, supportsVideo: false, ...price };
}

function flatEntry(providerId: ProviderId, tier: ModelTier, perMTok: number): CatalogEntry {
  return entry(providerId, tier, { inputPerMTok: perMTok, outputPerMTok: perMTok });
}

function permutations<Item>(items: readonly Item[]): Item[][] {
  if (items.length <= 1) {
    return [[...items]];
  }
  return items.flatMap((item, index) => permutations(items.toSpliced(index, 1)).map((rest) => [item, ...rest]));
}

const PRICED_CATALOG: readonly CatalogEntry[] = [
  flatEntry("anthropic", "fast", 3),
  flatEntry("anthropic", "standard", 4),
  flatEntry("openai", "fast", 2),
  flatEntry("openai", "standard", 6),
  flatEntry("xai", "fast", 1),
  flatEntry("xai", "standard", 5),
];

describe("cheapest-first routing — price ordering", () => {
  it.each([
    { configured: ["anthropic", "openai", "xai"], fast: "xai-fast", standard: "anthropic-standard" },
    { configured: ["anthropic", "openai"], fast: "openai-fast", standard: "anthropic-standard" },
    { configured: ["openai", "xai"], fast: "xai-fast", standard: "xai-standard" },
    { configured: ["openai"], fast: "openai-fast", standard: "openai-standard" },
  ] as const)("picks the cheapest model per tier among $configured", ({ configured, fast, standard }) => {
    const router = createModelRouter(configured, "auto", PRICED_CATALOG);

    expect(router.selectForTier("fast")?.model).toBe(fast);
    expect(router.selectForTier("standard")?.model).toBe(standard);
  });

  it("compares a blend of three input tokens per output token, not the input price alone", () => {
    const router = createModelRouter(["anthropic", "openai"], "auto", [
      entry("anthropic", "fast", { inputPerMTok: 1, outputPerMTok: 20 }),
      entry("openai", "fast", { inputPerMTok: 4, outputPerMTok: 4 }),
    ]);

    expect(router.selectForTier("fast")?.providerId).toBe("openai");
  });
});

describe("cheapest-first routing — ties", () => {
  const providers: readonly ProviderId[] = ["anthropic", "openai", "xai"];
  const tied = providers.map((providerId) => flatEntry(providerId, "fast", 2));
  const expected = PROVIDER_IDS.find((providerId) => providers.includes(providerId));

  it.each(permutations(providers).map((configured) => ({ configured, order: configured.join(", ") })))(
    "breaks an equal price the same way when configured as $order",
    ({ configured }) => {
      const reversedCatalog = tied.toReversed();

      expect(createModelRouter(configured, "auto", tied).selectForTier("fast")?.providerId).toBe(expected);
      expect(createModelRouter(configured, "auto", reversedCatalog).selectForTier("fast")?.providerId).toBe(expected);
    },
  );
});

describe("cheapest-first routing — vision capability", () => {
  const catalog: readonly CatalogEntry[] = [
    entry("xai", "fast", { inputPerMTok: 1, outputPerMTok: 1, supportsVision: false }),
    entry("openai", "fast", { inputPerMTok: 2, outputPerMTok: 2 }),
    entry("xai", "standard", { inputPerMTok: 3, outputPerMTok: 3, supportsVision: false }),
    entry("anthropic", "standard", { inputPerMTok: 9, outputPerMTok: 9 }),
  ];

  it("skips a cheaper model that cannot take images", () => {
    const router = createModelRouter(["xai", "openai"], "auto", catalog);

    expect(router.select({ purpose: "navigation" })?.model).toBe("xai-fast");
    expect(router.select({ purpose: "navigation", requiresVision: true })?.model).toBe("openai-fast");
  });

  it("prefers a dearer vision model of the requested tier over a cheaper lower tier", () => {
    const router = createModelRouter(["openai", "anthropic"], "auto", catalog);

    expect(router.selectForTier("standard", true)?.model).toBe("anthropic-standard");
  });

  it("selects nothing when no configured provider can take images", () => {
    const router = createModelRouter(["xai"], "auto", catalog);

    expect(router.select({ purpose: "judgment", requiresVision: true })).toBeUndefined();
  });
});

const ENVIRONMENT = { ANTHROPIC_API_KEY: "anthropic-test-key", OPENAI_API_KEY: "openai-test-key", XAI_API_KEY: "xai-test-key" };
const USAGE = { input_tokens: 1_000_000, output_tokens: 0 };

interface MockedProviders {
  routed: RoutedLlm;
  calls: string[];
}

async function mockedRuntime(overrides: Record<string, Price>, failingHost?: string): Promise<MockedProviders> {
  const calls: string[] = [];
  const fetchImplementation: typeof fetch = (input) => {
    const { host } = new URL(input instanceof Request ? input.url : input);
    calls.push(host);
    const body =
      host === failingHost
        ? { error: { message: "overloaded" } }
        : { choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: USAGE.input_tokens, completion_tokens: USAGE.output_tokens } };
    return Promise.resolve(new Response(JSON.stringify(body), { status: host === failingHost ? 500 : 200 }));
  };
  const runtime = createLlmRuntime({
    environment: ENVIRONMENT,
    fetchImplementation,
    pricingOverrides: overrides,
    anthropicClientFactory: () => ({
      messages: {
        create: () => {
          calls.push("anthropic");
          return Promise.resolve({ content: [{ type: "text", text: "ok" }], usage: USAGE });
        },
      },
    }),
  });
  return { routed: await runtime.createRouted(), calls };
}

function ask(client: AnthropicMediaLike, model: string): Promise<unknown> {
  return client.messages.create({ model, max_tokens: 16, messages: [{ role: "user", content: "hello" }] });
}

function budgeted(routed: RoutedLlm, caps: BudgetCaps): { client: AnthropicMediaLike; budget: BudgetTracker } {
  const budget = BudgetTracker.fromCaps(caps);
  return { client: createBudgetedClientFactory(routed.clientFactory, budget, routed.pricing)(), budget };
}

function fastModelOf(routed: RoutedLlm): string {
  return routed.router.select({ purpose: "navigation" })?.model ?? "";
}

const CHEAP_ANTHROPIC: Record<string, Price> = { "claude-haiku-4-5": { inputPerMTok: 0.01, outputPerMTok: 0.01 } };

describe("cheapest-first routing — mocked providers", () => {
  it.each([
    { label: "the catalog prices", overrides: {}, expected: "api.x.ai" },
    { label: "a repriced anthropic model", overrides: CHEAP_ANTHROPIC, expected: "anthropic" },
    { label: "a repriced xai model", overrides: { "grok-4-fast": { inputPerMTok: 90, outputPerMTok: 90 } }, expected: "api.openai.com" },
  ])("calls the cheapest provider under $label", async ({ overrides, expected }) => {
    const { routed, calls } = await mockedRuntime(overrides);

    await ask(routed.clientFactory(), fastModelOf(routed));

    expect(calls).toEqual([expected]);
  });

  it("surfaces a provider error without falling over to a dearer provider or billing usage", async () => {
    const { routed, calls } = await mockedRuntime({}, "api.x.ai");
    const { client, budget } = budgeted(routed, { maxLlmCalls: 5, maxUsdPerRun: 1 });

    const failure = await ask(client, fastModelOf(routed)).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ProviderRequestError);
    expect(failure).toMatchObject({ providerId: "xai", httpStatus: 500 });
    expect(calls).toEqual(["api.x.ai"]);
    expect(routed.usageSummary().entries).toEqual([]);
    expect(budget).toMatchObject({ llmCallsUsed: 1, costUsd: 0 });
  });

  it("stops calling every provider once the call cap is reached, failed calls included", async () => {
    const { routed, calls } = await mockedRuntime({}, "api.x.ai");
    const { client } = budgeted(routed, { maxLlmCalls: 2 });

    await expect(ask(client, "grok-4-fast")).rejects.toThrow(ProviderRequestError);
    await ask(client, "gpt-5-mini");

    await expect(ask(client, "claude-haiku-4-5")).rejects.toThrow(BudgetExhaustedError);
    await expect(ask(client, "gpt-5-mini")).rejects.toThrow(BudgetExhaustedError);
    expect(calls).toEqual(["api.x.ai", "api.openai.com"]);
  });

  it("stops calling providers once the spend cap is reached", async () => {
    const { routed, calls } = await mockedRuntime({});
    const { client, budget } = budgeted(routed, { maxUsdPerRun: 1 });

    await ask(client, "claude-haiku-4-5");

    await expect(ask(client, "grok-4-fast")).rejects.toMatchObject({ name: "BudgetExhaustedError", limit: "maxUsdPerRun" });
    expect(budget.costUsd).toBe(1);
    expect(calls).toEqual(["anthropic"]);
    expect(routed.usageSummary()).toMatchObject({ entries: [{ providerId: "anthropic", calls: 1, costUsd: 1 }] });
  });
});

describe("cheapest-first routing — fails closed", () => {
  const create = vi.fn<AnthropicMediaLike["messages"]["create"]>(() => Promise.resolve({ content: [], usage: USAGE }));
  const clients: ProviderClients = { openai: { messages: { create } } };
  const routedClient = (): AnthropicMediaLike => createRoutedClient({ clients, ledger: new UsageLedger(), catalog: PRICED_CATALOG });

  it("refuses a model with no price before any provider is called or budget is used", async () => {
    create.mockClear();
    const budget = BudgetTracker.fromCaps({ maxLlmCalls: 3 });
    const client = createBudgetedClientFactory(routedClient, budget, catalogPricingTable(PRICED_CATALOG))();

    await expect(ask(client, "mystery-model")).rejects.toThrow(UnpricedModelError);
    expect(create).not.toHaveBeenCalled();
    expect(budget.llmCallsUsed).toBe(0);
  });

  it.each([
    ["a model outside the catalog", "mystery-model"],
    ["a model whose provider is not configured", "xai-fast"],
  ])("refuses %s without calling another provider", async (_label, model) => {
    create.mockClear();

    await expect(ask(routedClient(), model)).rejects.toThrow(ProviderUnavailableError);
    expect(create).not.toHaveBeenCalled();
  });
});
