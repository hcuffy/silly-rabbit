import { DEFAULT_OPUS_MODEL, DEFAULT_SONNET_MODEL, resolveModelPricing, type ModelPricingTable } from "./judge.js";

export const RUN_MODELS: readonly string[] = [DEFAULT_SONNET_MODEL, DEFAULT_OPUS_MODEL];

export function assertRunModelsPriced(modelPricing?: ModelPricingTable, models: readonly string[] = RUN_MODELS): void {
  for (const model of models) {
    resolveModelPricing(model, modelPricing);
  }
}
