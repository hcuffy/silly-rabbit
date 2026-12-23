import { BudgetTracker, createBudgetedClientFactory, type AnthropicLike, type BudgetCaps, type ModelPricingTable } from "@silly-rabbit/engine";

export interface UsageTotals {
  readonly llmCallsUsed: number;
  readonly costUsd: number;
}

export interface TrackedClientFactory {
  clientFactory: () => AnthropicLike;
  totals: UsageTotals;
}

export function trackClientUsage(
  clientFactory: () => AnthropicLike,
  modelPricing?: ModelPricingTable,
  budgetCaps?: BudgetCaps,
): TrackedClientFactory {
  const budget = BudgetTracker.fromCaps(budgetCaps);
  const totals: UsageTotals = {
    get llmCallsUsed() {
      return budget.llmCallsUsed;
    },
    get costUsd() {
      return budget.costUsd;
    },
  };

  return { clientFactory: createBudgetedClientFactory(clientFactory, budget, modelPricing), totals };
}
