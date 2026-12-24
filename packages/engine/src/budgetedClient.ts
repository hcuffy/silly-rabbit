import type { BudgetTracker } from "./budget.js";
import { ProviderSafetyCheckError } from "./llm/providerErrors.js";
import { computeCostUsd, resolveModelPricing, type AnthropicMediaLike, type ModelPricingTable } from "./judge.js";

export function createBudgetedClientFactory(
  clientFactory: () => AnthropicMediaLike,
  budget: BudgetTracker,
  modelPricing?: ModelPricingTable,
): () => AnthropicMediaLike {
  return () => {
    const client = clientFactory();
    return {
      messages: {
        create: async (parameters) => {
          resolveModelPricing(parameters.model, modelPricing);
          budget.assertAvailable();
          budget.record(1, 0);
          try {
            const response = await client.messages.create(parameters);
            budget.record(0, computeCostUsd(parameters.model, response.usage, modelPricing));
            return response;
          } catch (error) {
            if (error instanceof ProviderSafetyCheckError && error.usage) {
              budget.record(0, computeCostUsd(parameters.model, error.usage, modelPricing));
            }
            throw error;
          }
        },
      },
    };
  };
}
