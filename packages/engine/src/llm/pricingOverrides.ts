import { z } from "zod";
import type { ModelPricingTable } from "../judge.js";
import { MODEL_CATALOG, type CatalogEntry } from "./modelCatalog.js";

export const PRICING_OVERRIDES_ENVIRONMENT_VARIABLE = "MODEL_PRICING_OVERRIDES";

export class InvalidPricingOverridesError extends Error {
  constructor(message: string) {
    super(`${PRICING_OVERRIDES_ENVIRONMENT_VARIABLE} is invalid: ${message}`);
    this.name = "InvalidPricingOverridesError";
  }
}

const PriceSchema = z.strictObject({
  inputPerMTok: z.number().finite().min(0),
  outputPerMTok: z.number().finite().min(0),
});

const PricingOverridesSchema = z.record(z.string(), PriceSchema);

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new InvalidPricingOverridesError('expected JSON such as {"gpt-6.3-astra":{"inputPerMTok":2,"outputPerMTok":12}}');
  }
}

export function validatePricingOverrides(candidate: unknown, catalog: readonly CatalogEntry[] = MODEL_CATALOG): ModelPricingTable {
  const parsed = PricingOverridesSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new InvalidPricingOverridesError(parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "));
  }
  const knownModels = new Set(catalog.map((entry) => entry.model));
  const unknownModels = Object.keys(parsed.data).filter((model) => !knownModels.has(model));
  if (unknownModels.length > 0) {
    const quoted = unknownModels.map((model) => `"${model}"`).join(", ");
    throw new InvalidPricingOverridesError(`unknown model(s) ${quoted}; only catalog models can be repriced: ${[...knownModels].join(", ")}`);
  }
  return parsed.data;
}

export function parsePricingOverrides(raw: string | undefined, catalog: readonly CatalogEntry[] = MODEL_CATALOG): ModelPricingTable {
  const trimmed = raw?.trim();
  return trimmed ? validatePricingOverrides(parseJson(trimmed), catalog) : {};
}

export function applyPricingOverrides(catalog: readonly CatalogEntry[], overrides: ModelPricingTable): CatalogEntry[] {
  return catalog.map((entry) => {
    const override = Object.hasOwn(overrides, entry.model) ? overrides[entry.model] : undefined;
    return override ? { ...entry, inputPerMTok: override.inputPerMTok, outputPerMTok: override.outputPerMTok } : entry;
  });
}
