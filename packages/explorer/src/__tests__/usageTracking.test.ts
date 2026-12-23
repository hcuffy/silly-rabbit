import type { AnthropicLike, AnthropicMessageResponse } from "@silly-rabbit/engine";
import { BudgetExhaustedError, DEFAULT_SONNET_MODEL, UnpricedModelError } from "@silly-rabbit/engine";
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

  it("with maxLlmCalls set, throws BudgetExhaustedError before the call that would exceed it and never reaches the client", async () => {
    const create = vi.fn(() => Promise.resolve(response(10, 10)));
    const { clientFactory, totals } = trackClientUsage(() => ({ messages: { create } }), undefined, { maxLlmCalls: 2 });
    const client = clientFactory();
    const parameters = { model: DEFAULT_SONNET_MODEL, max_tokens: 1024, messages: [{ role: "user" as const, content: "hi" }] };

    await client.messages.create(parameters);
    await client.messages.create(parameters);
    await expect(client.messages.create(parameters)).rejects.toBeInstanceOf(BudgetExhaustedError);

    expect(create).toHaveBeenCalledTimes(2);
    expect(totals.llmCallsUsed).toBe(2);
  });

  it("with maxUsdPerRun set, stops calling once recorded spend reaches the cap", async () => {
    const create = vi.fn(() => Promise.resolve(response(1_000_000, 0)));
    const { clientFactory, totals } = trackClientUsage(() => ({ messages: { create } }), undefined, { maxUsdPerRun: 2 });
    const client = clientFactory();
    const parameters = { model: DEFAULT_SONNET_MODEL, max_tokens: 1024, messages: [{ role: "user" as const, content: "hi" }] };

    await client.messages.create(parameters);
    await expect(client.messages.create(parameters)).rejects.toMatchObject({ name: "BudgetExhaustedError", limit: "maxUsdPerRun" });

    expect(create).toHaveBeenCalledTimes(1);
    expect(totals.costUsd).toBeCloseTo(3, 10);
  });

  it("the cap is shared across every client the factory mints, so one budget covers every LLM call site in a run", async () => {
    const create = vi.fn(() => Promise.resolve(response(1, 1)));
    const { clientFactory } = trackClientUsage(() => ({ messages: { create } }), undefined, { maxLlmCalls: 1 });
    const parameters = { model: DEFAULT_SONNET_MODEL, max_tokens: 1024, messages: [{ role: "user" as const, content: "hi" }] };

    await clientFactory().messages.create(parameters);
    await expect(clientFactory().messages.create(parameters)).rejects.toBeInstanceOf(BudgetExhaustedError);
  });
});
