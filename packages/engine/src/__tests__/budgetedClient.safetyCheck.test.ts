import { describe, expect, it } from "vitest";
import { BudgetTracker } from "../budget.js";
import { createBudgetedClientFactory } from "../budgetedClient.js";
import { catalogPricingTable } from "../llm/modelCatalog.js";
import { ProviderRequestError, ProviderSafetyCheckError } from "../llm/providerErrors.js";

const PRICING = catalogPricingTable();
const REQUEST = { model: "gpt-6.3-astra", max_tokens: 10, messages: [{ role: "user" as const, content: "x" }] };
const CHECKS = [{ id: "sc_1", message: "m" }];
const BILLED = { input_tokens: 1_000_000, output_tokens: 1_000_000 };

function budgetedFailing(failure: Error, budget: BudgetTracker) {
  return createBudgetedClientFactory(() => ({ messages: { create: () => Promise.reject(failure) } }), budget, PRICING)();
}

describe("createBudgetedClientFactory — safety-check turns count toward the spend cap", () => {
  it("adds the cost of a billed safety-check turn so MAX_USD_PER_RUN is not undercounted", async () => {
    const budget = BudgetTracker.fromCaps({ maxUsdPerRun: 100 });
    const failure = new ProviderSafetyCheckError("openai", "gpt-6.3-astra", { checks: CHECKS, usage: BILLED });

    await expect(budgetedFailing(failure, budget).messages.create(REQUEST)).rejects.toBe(failure);

    expect(budget.llmCallsUsed).toBe(1);
    expect(budget.costUsd).toBeCloseTo(17.5, 8);
  });

  it("counts the call but adds no cost when there is no usage, or when the failure is unrelated", async () => {
    const budget = BudgetTracker.fromCaps({});
    await expect(
      budgetedFailing(new ProviderSafetyCheckError("openai", "gpt-6.3-astra", { checks: CHECKS }), budget).messages.create(REQUEST),
    ).rejects.toBeInstanceOf(ProviderSafetyCheckError);
    await expect(budgetedFailing(new ProviderRequestError("openai", "boom", 500), budget).messages.create(REQUEST)).rejects.toBeInstanceOf(
      ProviderRequestError,
    );

    expect(budget.llmCallsUsed).toBe(2);
    expect(budget.costUsd).toBe(0);
  });

  it("stops the run once billed safety-check turns exhaust the spend cap", async () => {
    const budget = BudgetTracker.fromCaps({ maxUsdPerRun: 10 });
    const failure = new ProviderSafetyCheckError("openai", "gpt-6.3-astra", { checks: CHECKS, usage: BILLED });
    await budgetedFailing(failure, budget)
      .messages.create(REQUEST)
      .catch(() => undefined);

    await expect(budgetedFailing(failure, budget).messages.create(REQUEST)).rejects.toThrow(/spend cap reached/);
  });
});
