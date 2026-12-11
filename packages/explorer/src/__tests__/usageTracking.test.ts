import type { AnthropicLike, AnthropicMessageResponse } from "@silly-rabbit/engine";
import { DEFAULT_SONNET_MODEL, UnpricedModelError } from "@silly-rabbit/engine";
import { describe, expect, it, vi } from "vitest";
import { trackClientUsage } from "../usageTracking.js";

function response(inputTokens: number, outputTokens: number): AnthropicMessageResponse {
  return { content: [], usage: { input_tokens: inputTokens, output_tokens: outputTokens } };
}

function fakeClient(responses: AnthropicMessageResponse[]): AnthropicLike {
  let index = 0;
  return {
    messages: {
      create: () => {
        const next = responses[index] ?? responses[responses.length - 1];
        index += 1;
        return Promise.resolve(next!);
      },
    },
  };
}

describe("trackClientUsage (D8 cost-tracking fix — previously Run.llmCallsUsed/costUsd were always 0)", () => {
  it("starts at zero before any call is made", () => {
    const { totals } = trackClientUsage(() => fakeClient([response(0, 0)]));
    expect(totals).toEqual({ llmCallsUsed: 0, costUsd: 0 });
  });

  it("counts exactly one call and computes a nonzero cost for it", async () => {
    const { clientFactory, totals } = trackClientUsage(() => fakeClient([response(1000, 500)]));
    const client = clientFactory();
    await client.messages.create({
      model: DEFAULT_SONNET_MODEL,
      max_tokens: 1024,
      tools: [],
      tool_choice: { type: "tool", name: "x" },
      messages: [{ role: "user", content: "hi" }],
    });

    expect(totals.llmCallsUsed).toBe(1);
    expect(totals.costUsd).toBeCloseTo((1000 * 3 + 500 * 15) / 1_000_000, 10);
  });

  it(
    "accumulates across multiple calls, including calls from multiple clientFactory() invocations " +
      "(same underlying totals object, not reset per call)",
    async () => {
      const { clientFactory, totals } = trackClientUsage(() => fakeClient([response(100, 50)]));

      const clientA = clientFactory();
      await clientA.messages.create({
        model: DEFAULT_SONNET_MODEL,
        max_tokens: 1024,
        tools: [],
        tool_choice: { type: "tool", name: "x" },
        messages: [{ role: "user", content: "one" }],
      });

      const clientB = clientFactory();
      await clientB.messages.create({
        model: DEFAULT_SONNET_MODEL,
        max_tokens: 1024,
        tools: [],
        tool_choice: { type: "tool", name: "x" },
        messages: [{ role: "user", content: "two" }],
      });

      expect(totals.llmCallsUsed).toBe(2);
      expect(totals.costUsd).toBeCloseTo(2 * ((100 * 3 + 50 * 15) / 1_000_000), 10);
    },
  );

  it("an unpriced model throws UnpricedModelError before the client is called", async () => {
    const create = vi.fn();
    const { clientFactory, totals } = trackClientUsage(() => ({ messages: { create } }));
    const client = clientFactory();

    await expect(
      client.messages.create({
        model: "some-unpriced-model",
        max_tokens: 1024,
        tools: [],
        tool_choice: { type: "tool", name: "x" },
        messages: [{ role: "user", content: "hi" }],
      }),
    ).rejects.toThrow(UnpricedModelError);

    expect(create).not.toHaveBeenCalled();
    expect(totals.llmCallsUsed).toBe(0);
    expect(totals.costUsd).toBe(0);
  });

  it("an unpriced model with an override price is tracked using that price", async () => {
    const { clientFactory, totals } = trackClientUsage(() => fakeClient([response(1000, 1000)]), {
      "some-unpriced-model": { inputPerMTok: 1, outputPerMTok: 2 },
    });
    const client = clientFactory();
    await client.messages.create({
      model: "some-unpriced-model",
      max_tokens: 1024,
      tools: [],
      tool_choice: { type: "tool", name: "x" },
      messages: [{ role: "user", content: "hi" }],
    });

    expect(totals.llmCallsUsed).toBe(1);
    expect(totals.costUsd).toBeCloseTo((1000 * 1 + 1000 * 2) / 1_000_000, 10);
  });
});
