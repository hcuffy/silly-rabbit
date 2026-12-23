import { describe, expect, it, vi } from "vitest";
import { BudgetExhaustedError, BudgetTracker } from "../budget.js";
import { createBudgetedClientFactory } from "../budgetedClient.js";
import { DEFAULT_SONNET_MODEL, type AnthropicLike, type AnthropicMessageResponse } from "../judge.js";

const CALL_PARAMETERS = {
  model: DEFAULT_SONNET_MODEL,
  max_tokens: 1024,
  messages: [{ role: "user" as const, content: "hi" }],
};

function response(inputTokens: number, outputTokens: number): AnthropicMessageResponse {
  return { content: [], usage: { input_tokens: inputTokens, output_tokens: outputTokens } };
}

function countingClient(next: () => Promise<AnthropicMessageResponse>): { client: AnthropicLike; create: ReturnType<typeof vi.fn> } {
  const create = vi.fn(next);
  return { client: { messages: { create } }, create };
}

describe("BudgetTracker", () => {
  it("is not exhausted with no caps, however much is recorded", () => {
    const budget = BudgetTracker.fromCaps();
    budget.record(10_000, 10_000);
    expect(budget.exhausted()).toBe(false);
    expect(() => budget.assertAvailable()).not.toThrow();
  });

  it("reports maxLlmCalls as the exhausted limit once calls reach the cap", () => {
    const budget = BudgetTracker.fromCaps({ maxLlmCalls: 2 });
    budget.record(2, 0);
    expect(budget.exhaustedLimit()).toBe("maxLlmCalls");
  });

  it("reports maxUsdPerRun as the exhausted limit once spend reaches the cap", () => {
    const budget = BudgetTracker.fromCaps({ maxUsdPerRun: 0.5 });
    budget.record(1, 0.5);
    expect(budget.exhaustedLimit()).toBe("maxUsdPerRun");
  });

  it("assertAvailable throws a typed BudgetExhaustedError carrying the limit and usage", () => {
    const budget = BudgetTracker.fromCaps({ maxLlmCalls: 1 });
    budget.record(1, 0.25);
    try {
      budget.assertAvailable();
      expect.unreachable("assertAvailable should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(BudgetExhaustedError);
      expect((error as BudgetExhaustedError).limit).toBe("maxLlmCalls");
      expect((error as BudgetExhaustedError).llmCallsUsed).toBe(1);
      expect((error as BudgetExhaustedError).costUsd).toBe(0.25);
    }
  });
});

describe("createBudgetedClientFactory", () => {
  it("allows exactly maxLlmCalls calls, then throws BudgetExhaustedError before the underlying client is reached", async () => {
    const { client, create } = countingClient(() => Promise.resolve(response(10, 10)));
    const budget = BudgetTracker.fromCaps({ maxLlmCalls: 2 });
    const budgeted = createBudgetedClientFactory(() => client, budget)();

    await budgeted.messages.create(CALL_PARAMETERS);
    await budgeted.messages.create(CALL_PARAMETERS);
    await expect(budgeted.messages.create(CALL_PARAMETERS)).rejects.toBeInstanceOf(BudgetExhaustedError);

    expect(create).toHaveBeenCalledTimes(2);
    expect(budget.llmCallsUsed).toBe(2);
  });

  it("stops further calls once maxUsdPerRun is reached, without a call that would start past the cap", async () => {
    const { client, create } = countingClient(() => Promise.resolve(response(1_000_000, 0)));
    const budget = BudgetTracker.fromCaps({ maxUsdPerRun: 2 });
    const budgeted = createBudgetedClientFactory(() => client, budget)();

    await budgeted.messages.create(CALL_PARAMETERS);
    expect(budget.costUsd).toBeCloseTo(3, 10);
    await expect(budgeted.messages.create(CALL_PARAMETERS)).rejects.toMatchObject({ name: "BudgetExhaustedError", limit: "maxUsdPerRun" });

    expect(create).toHaveBeenCalledTimes(1);
  });

  it("counts a failed call against maxLlmCalls so error-retry loops cannot run past the cap", async () => {
    const { client, create } = countingClient(() => Promise.reject(new Error("network down")));
    const budget = BudgetTracker.fromCaps({ maxLlmCalls: 2 });
    const budgeted = createBudgetedClientFactory(() => client, budget)();

    await expect(budgeted.messages.create(CALL_PARAMETERS)).rejects.toThrow("network down");
    await expect(budgeted.messages.create(CALL_PARAMETERS)).rejects.toThrow("network down");
    await expect(budgeted.messages.create(CALL_PARAMETERS)).rejects.toBeInstanceOf(BudgetExhaustedError);

    expect(create).toHaveBeenCalledTimes(2);
  });

  it("shares one budget across clients minted by separate clientFactory() invocations", async () => {
    const { client, create } = countingClient(() => Promise.resolve(response(1, 1)));
    const budget = BudgetTracker.fromCaps({ maxLlmCalls: 1 });
    const factory = createBudgetedClientFactory(() => client, budget);

    await factory().messages.create(CALL_PARAMETERS);
    await expect(factory().messages.create(CALL_PARAMETERS)).rejects.toBeInstanceOf(BudgetExhaustedError);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
