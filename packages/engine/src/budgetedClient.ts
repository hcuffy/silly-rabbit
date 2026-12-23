import type { BudgetTracker } from "./budget.js";
import { computeCostUsd, resolveModelPricing, type AnthropicLike, type ModelPricingTable } from "./judge.js";

export function createBudgetedClientFactory(
  clientFactory: () => AnthropicLike,
  budget: BudgetTracker,
  modelPricing?: ModelPricingTable,
): () => AnthropicLike {
  return () => {
    const client = clientFactory();
    return {
      messages: {
        create: async (parameters) => {
          resolveModelPricing(parameters.model, modelPricing);
          budget.assertAvailable();
          budget.record(1, 0);
          const response = await client.messages.create(parameters);
          budget.record(0, computeCostUsd(parameters.model, response.usage, modelPricing));
          return response;
        },
      },
    };
  };
}
