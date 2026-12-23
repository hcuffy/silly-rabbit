export const DEFAULT_SONNET_MODEL = "claude-sonnet-4-6";
export const DEFAULT_OPUS_MODEL = "claude-opus-4-8";

export interface ModelPricing {
  inputPerMTok: number;
  outputPerMTok: number;
}

export type ModelPricingTable = Record<string, ModelPricing>;

const BUNDLED_MODEL_PRICING: ModelPricingTable = {
  [DEFAULT_SONNET_MODEL]: { inputPerMTok: 3, outputPerMTok: 15 },
  [DEFAULT_OPUS_MODEL]: { inputPerMTok: 5, outputPerMTok: 25 },
};

export class UnpricedModelError extends Error {
  readonly model: string;

  constructor(model: string) {
    super(
      `No price known for model "${model}", so MAX_USD_PER_RUN cannot be enforced and the run was stopped before any call. ` +
        `Provide a price via the modelPricing option: { "${model}": { inputPerMTok: <usd>, outputPerMTok: <usd> } }.`,
    );
    this.name = "UnpricedModelError";
    this.model = model;
  }
}

export class InvalidModelPricingError extends Error {
  readonly model: string;

  constructor(model: string) {
    super(`Price for model "${model}" must have finite, non-negative inputPerMTok and outputPerMTok values.`);
    this.name = "InvalidModelPricingError";
    this.model = model;
  }
}

function lookupPricing(table: ModelPricingTable | undefined, model: string): ModelPricing | undefined {
  return table && Object.hasOwn(table, model) ? table[model] : undefined;
}

function isValidPrice(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

export function resolveModelPricing(model: string, overrides?: ModelPricingTable): ModelPricing {
  const pricing = lookupPricing(overrides, model) ?? lookupPricing(BUNDLED_MODEL_PRICING, model);
  if (!pricing) {
    throw new UnpricedModelError(model);
  }
  if (!isValidPrice(pricing.inputPerMTok) || !isValidPrice(pricing.outputPerMTok)) {
    throw new InvalidModelPricingError(model);
  }
  return pricing;
}

export function computeCostUsd(model: string, usage: { input_tokens: number; output_tokens: number }, overrides?: ModelPricingTable): number {
  const pricing = resolveModelPricing(model, overrides);
  return (usage.input_tokens * pricing.inputPerMTok + usage.output_tokens * pricing.outputPerMTok) / 1_000_000;
}
