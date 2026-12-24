import { describe, expect, it, vi } from "vitest";
import type { AnthropicMediaLike } from "../../judge.js";
import { createRoutedClient } from "../routedClient.js";
import { UsageLedger } from "../usageLedger.js";
import { adaptVisionClient } from "../visionClientAdapter.js";
import { ProviderRequestError, ProviderSafetyCheckError } from "../providerErrors.js";

const RESPONSE = { content: [{ type: "text" as const, text: "ok" }], usage: { input_tokens: 1, output_tokens: 1 } };

function spyClient(): { client: AnthropicMediaLike; create: ReturnType<typeof vi.fn> } {
  const create = vi.fn(() => Promise.resolve(RESPONSE));
  return { client: { messages: { create } }, create };
}

describe("createRoutedClient — safety acknowledgement forwarding", () => {
  it("forwards acknowledged safety checks to openai only", async () => {
    const openai = spyClient();
    const xai = spyClient();
    const routed = createRoutedClient({ clients: { openai: openai.client, xai: xai.client }, ledger: new UsageLedger() });
    const parameters = { max_tokens: 10, messages: [{ role: "user" as const, content: "x" }], acknowledgedSafetyChecks: [{ id: "sc_1" }] };

    await routed.messages.create({ ...parameters, model: "gpt-6.3-astra" });
    await routed.messages.create({ ...parameters, model: "grok-4" });

    expect(openai.create.mock.calls[0]?.[0]).toMatchObject({ acknowledgedSafetyChecks: [{ id: "sc_1" }] });
    expect(xai.create.mock.calls[0]?.[0]).not.toHaveProperty("acknowledgedSafetyChecks");
  });

  it("never mutates the caller's parameters when stripping", async () => {
    const xai = spyClient();
    const routed = createRoutedClient({ clients: { xai: xai.client }, ledger: new UsageLedger() });
    const parameters = {
      model: "grok-4",
      max_tokens: 10,
      messages: [{ role: "user" as const, content: "x" }],
      acknowledgedSafetyChecks: [{ id: "sc_1" }],
    };
    await routed.messages.create(parameters);
    expect(parameters.acknowledgedSafetyChecks).toEqual([{ id: "sc_1" }]);
  });
});

describe("adaptVisionClient", () => {
  it("passes text and image blocks through untouched", async () => {
    const spy = spyClient();
    const content = [
      { type: "image" as const, source: { type: "base64" as const, media_type: "image/png" as const, data: "AAAA" } },
      { type: "text" as const, text: "look" },
    ];
    await adaptVisionClient(spy.client).messages.create({ model: "claude-sonnet-4-6", max_tokens: 10, messages: [{ role: "user", content }] });
    expect(spy.create.mock.calls[0]?.[0]).toMatchObject({ messages: [{ role: "user", content }] });
  });

  it("refuses video blocks before any request reaches the Anthropic SDK", async () => {
    const spy = spyClient();
    const failure = await adaptVisionClient(spy.client)
      .messages.create({
        model: "claude-sonnet-4-6",
        max_tokens: 10,
        messages: [{ role: "user", content: [{ type: "video", source: { type: "base64", media_type: "video/webm", data: "AAAA" } }] }],
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ProviderRequestError);
    expect(spy.create).not.toHaveBeenCalled();
  });
});

describe("createRoutedClient — safety-check turns are billed", () => {
  const usage = { input_tokens: 1_000_000, output_tokens: 1_000_000 };

  it("records the usage and cost of a turn that ended in a safety check, then rethrows it", async () => {
    const failure = new ProviderSafetyCheckError("openai", "gpt-6.3-astra", { checks: [{ id: "sc_1", message: "m" }], usage });
    const ledger = new UsageLedger();
    const routed = createRoutedClient({ clients: { openai: { messages: { create: () => Promise.reject(failure) } } }, ledger });

    await expect(routed.messages.create({ model: "gpt-6.3-astra", max_tokens: 10, messages: [{ role: "user", content: "x" }] })).rejects.toBe(
      failure,
    );

    const summary = ledger.summary("auto");
    expect(summary.entries).toHaveLength(1);
    expect(summary.entries[0]).toMatchObject({
      providerId: "openai",
      model: "gpt-6.3-astra",
      calls: 1,
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(summary.entries[0]?.costUsd).toBeCloseTo(17.5, 8);
  });

  it("records nothing when the safety check carried no usage or the failure was something else", async () => {
    const ledger = new UsageLedger();
    const noUsage = new ProviderSafetyCheckError("openai", "gpt-6.3-astra", { checks: [{ id: "sc_1", message: "m" }] });
    const outage = new ProviderRequestError("openai", "boom", 500);
    for (const failure of [noUsage, outage]) {
      const routed = createRoutedClient({ clients: { openai: { messages: { create: () => Promise.reject(failure) } } }, ledger });
      await expect(routed.messages.create({ model: "gpt-6.3-astra", max_tokens: 10, messages: [{ role: "user", content: "x" }] })).rejects.toBe(
        failure,
      );
    }
    expect(ledger.summary("auto").entries).toEqual([]);
  });
});

describe("video rejection status", () => {
  const videoMessages = [
    {
      role: "user" as const,
      content: [{ type: "video" as const, source: { type: "base64" as const, media_type: "video/webm" as const, data: "AAAA" } }],
    },
  ];

  it("reports 415 from the Anthropic adapter so the judge falls back to stills", async () => {
    const failure = await adaptVisionClient(spyClient().client)
      .messages.create({ model: "claude-sonnet-4-6", max_tokens: 10, messages: videoMessages })
      .catch((error: unknown) => error);
    expect((failure as ProviderRequestError).httpStatus).toBe(415);
  });
});
