import { describe, expect, it, vi } from "vitest";
import type { AnthropicVisionLike } from "../../judge.js";
import { createLlmRuntime } from "../llmRuntime.js";
import { redactSecrets } from "../secretRedaction.js";
import { ProviderUnavailableError } from "../providerErrors.js";

const ANTHROPIC_KEY = "sk-ant-secret-anthropic-key";
const OPENAI_KEY = "sk-openai-secret-openai-key";

function recordingAnthropicFactory(): { factory: (apiKey: string) => AnthropicVisionLike; models: string[] } {
  const models: string[] = [];
  return {
    models,
    factory: () => ({
      messages: {
        create: (parameters) => {
          models.push(parameters.model);
          return Promise.resolve({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1000, output_tokens: 200 } });
        },
      },
    }),
  };
}

describe("createLlmRuntime", () => {
  it("reports availability booleans only and never any key material", async () => {
    const { factory } = recordingAnthropicFactory();
    const runtime = createLlmRuntime({
      environment: { ANTHROPIC_API_KEY: ANTHROPIC_KEY, OPENAI_API_KEY: OPENAI_KEY },
      anthropicClientFactory: factory,
    });
    const status = await runtime.status();

    expect(status.configuredProviderIds).toEqual(["anthropic", "openai"]);
    expect(status.providers.find((provider) => provider.id === "xai")?.configured).toBe(false);
    expect(status.recommendedDefault).toEqual({ providerId: "openai", model: "gpt-5-mini", tier: "fast" });
    expect(status.availableTiers).toEqual(["fast", "standard", "judge"]);
    const serialized = JSON.stringify(status);
    expect(serialized).not.toContain(ANTHROPIC_KEY);
    expect(serialized).not.toContain(OPENAI_KEY);
  });

  it("reports no default pick when nothing is configured", async () => {
    const runtime = createLlmRuntime({ environment: {}, anthropicClientFactory: recordingAnthropicFactory().factory });
    const status = await runtime.status();
    expect(status.configuredProviderIds).toEqual([]);
    expect(status.recommendedDefault).toBeNull();
  });

  it("treats claude-cli as opt-in and requires the binary to be present", async () => {
    const probe = vi.fn(() => Promise.resolve(true));
    const optedOut = createLlmRuntime({ environment: {}, anthropicClientFactory: recordingAnthropicFactory().factory, claudeCliProbe: probe });
    expect((await optedOut.status()).configuredProviderIds).toEqual([]);
    expect(probe).not.toHaveBeenCalled();

    const optedIn = createLlmRuntime({
      environment: { CLAUDE_CLI_ENABLED: "true" },
      anthropicClientFactory: recordingAnthropicFactory().factory,
      claudeCliProbe: probe,
    });
    expect((await optedIn.status()).configuredProviderIds).toEqual(["claude-cli"]);

    const missingBinary = createLlmRuntime({
      environment: { CLAUDE_CLI_ENABLED: "true" },
      anthropicClientFactory: recordingAnthropicFactory().factory,
      claudeCliProbe: () => Promise.resolve(false),
    });
    expect((await missingBinary.status()).configuredProviderIds).toEqual([]);
  });

  it("routes by model, records per-model usage and prices it from the catalog", async () => {
    const { factory, models } = recordingAnthropicFactory();
    const runtime = createLlmRuntime({ environment: { ANTHROPIC_API_KEY: ANTHROPIC_KEY }, anthropicClientFactory: factory });
    const routed = await runtime.createRouted("auto");
    const client = routed.clientFactory();

    await client.messages.create({ model: routed.judgeModels.standard, max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    await client.messages.create({ model: routed.judgeModels.standard, max_tokens: 10, messages: [{ role: "user", content: "y" }] });

    expect(models).toEqual(["claude-sonnet-4-6", "claude-sonnet-4-6"]);
    const summary = routed.usageSummary();
    expect(summary.routing).toBe("auto");
    expect(summary.entries).toHaveLength(1);
    expect(summary.entries[0]).toMatchObject({ providerId: "anthropic", model: "claude-sonnet-4-6", calls: 2, inputTokens: 2000, outputTokens: 400 });
    expect(summary.entries[0]?.costUsd).toBeCloseTo((2000 * 3 + 400 * 15) / 1_000_000, 8);
    expect(summary.totalInputTokens).toBe(2000);
  });

  it("dispatches an openai model through fetch with the bearer key", async () => {
    const fetchImplementation = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ choices: [{ message: { content: "hi" } }], usage: { prompt_tokens: 5, completion_tokens: 2 } }), {
          status: 200,
        }),
      ),
    );
    const runtime = createLlmRuntime({
      environment: { OPENAI_API_KEY: OPENAI_KEY },
      anthropicClientFactory: recordingAnthropicFactory().factory,
      fetchImplementation,
    });
    const routed = await runtime.createRouted("openai");
    await routed.clientFactory().messages.create({ model: routed.judgeModels.standard, max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    expect(routed.usageSummary().entries[0]).toMatchObject({ providerId: "openai", model: "gpt-5.1", calls: 1 });
    expect(JSON.stringify(routed.usageSummary())).not.toContain(OPENAI_KEY);
  });

  it("refuses a model whose provider is not configured instead of silently switching", async () => {
    const runtime = createLlmRuntime({
      environment: { ANTHROPIC_API_KEY: ANTHROPIC_KEY },
      anthropicClientFactory: recordingAnthropicFactory().factory,
    });
    const routed = await runtime.createRouted("auto");
    await expect(
      routed.clientFactory().messages.create({ model: "gpt-5-mini", max_tokens: 10, messages: [{ role: "user", content: "x" }] }),
    ).rejects.toBeInstanceOf(ProviderUnavailableError);
    await expect(
      routed.clientFactory().messages.create({ model: "unknown-model", max_tokens: 10, messages: [{ role: "user", content: "x" }] }),
    ).rejects.toThrow(/not in the routing catalog/);
  });

  it("falls back to the bundled judge models when nothing is configured", async () => {
    const runtime = createLlmRuntime({ environment: {}, anthropicClientFactory: recordingAnthropicFactory().factory });
    const routed = await runtime.createRouted();
    expect(routed.judgeModels).toEqual({ standard: "claude-sonnet-4-6", escalation: "claude-opus-4-8" });
  });
});

describe("redactSecrets", () => {
  it("removes exact secrets and key-shaped tokens", () => {
    const redacted = redactSecrets(`bad ${OPENAI_KEY} and sk-proj-abcdefghijkl and xai-abcdefghijkl`, [OPENAI_KEY]);
    expect(redacted).not.toContain(OPENAI_KEY);
    expect(redacted).not.toContain("sk-proj-abcdefghijkl");
    expect(redacted).not.toContain("xai-abcdefghijkl");
  });

  it("ignores very short secrets so ordinary text is not mangled", () => {
    expect(redactSecrets("abc abc", ["abc"])).toBe("abc abc");
  });
});
