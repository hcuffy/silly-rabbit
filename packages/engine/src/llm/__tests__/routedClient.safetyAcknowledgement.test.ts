import { describe, expect, it, vi } from "vitest";
import type { AnthropicMediaLike } from "../../judge.js";
import { createRoutedClient } from "../routedClient.js";
import { UsageLedger } from "../usageLedger.js";
import { adaptVisionClient } from "../visionClientAdapter.js";
import { ProviderRequestError } from "../providerErrors.js";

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
