import { providerSetupHint } from "./providerErrors.js";
import { MODEL_TIERS, PROVIDER_IDS, type ModelTier, type ProviderId } from "@silly-rabbit/shared";
import type { ModelPricingTable } from "../judge.js";

export interface CatalogEntry {
  providerId: ProviderId;
  model: string;
  tier: ModelTier;
  inputPerMTok: number;
  outputPerMTok: number;
  supportsVision: boolean;
  supportsVideo: boolean;
}

export const MODEL_CATALOG: readonly CatalogEntry[] = [
  {
    providerId: "claude-cli",
    model: "claude-cli:haiku",
    tier: "fast",
    inputPerMTok: 0,
    outputPerMTok: 0,
    supportsVision: false,
    supportsVideo: false,
  },
  {
    providerId: "claude-cli",
    model: "claude-cli:sonnet",
    tier: "standard",
    inputPerMTok: 0,
    outputPerMTok: 0,
    supportsVision: false,
    supportsVideo: false,
  },
  {
    providerId: "claude-cli",
    model: "claude-cli:opus",
    tier: "judge",
    inputPerMTok: 0,
    outputPerMTok: 0,
    supportsVision: false,
    supportsVideo: false,
  },
  { providerId: "anthropic", model: "claude-haiku-4-5", tier: "fast", inputPerMTok: 1, outputPerMTok: 5, supportsVision: true, supportsVideo: false },
  {
    providerId: "anthropic",
    model: "claude-sonnet-4-6",
    tier: "standard",
    inputPerMTok: 3,
    outputPerMTok: 15,
    supportsVision: true,
    supportsVideo: false,
  },
  {
    providerId: "anthropic",
    model: "claude-opus-4-8",
    tier: "judge",
    inputPerMTok: 5,
    outputPerMTok: 25,
    supportsVision: true,
    supportsVideo: false,
  },
  { providerId: "openai", model: "gpt-5-mini", tier: "fast", inputPerMTok: 0.25, outputPerMTok: 2, supportsVision: true, supportsVideo: false },
  { providerId: "openai", model: "gpt-5.1", tier: "standard", inputPerMTok: 1.25, outputPerMTok: 10, supportsVision: true, supportsVideo: false },
  { providerId: "openai", model: "gpt-6.3-astra", tier: "judge", inputPerMTok: 2.5, outputPerMTok: 15, supportsVision: true, supportsVideo: true },
  { providerId: "xai", model: "grok-4-fast", tier: "fast", inputPerMTok: 0.2, outputPerMTok: 0.5, supportsVision: true, supportsVideo: false },
  { providerId: "xai", model: "grok-4", tier: "standard", inputPerMTok: 3, outputPerMTok: 15, supportsVision: true, supportsVideo: false },
];

const TIER_RANK: Record<ModelTier, number> = { fast: 0, standard: 1, judge: 2 };
const PROVIDER_ORDER: Record<ProviderId, number> = Object.fromEntries(PROVIDER_IDS.map((id, index) => [id, index])) as Record<ProviderId, number>;

export function tierRank(tier: ModelTier): number {
  return TIER_RANK[tier];
}

export function providerOrder(providerId: ProviderId): number {
  return PROVIDER_ORDER[providerId];
}

export function blendedCostPerMTok(entry: CatalogEntry): number {
  return (entry.inputPerMTok * 3 + entry.outputPerMTok) / 4;
}

export function findCatalogEntry(model: string, catalog: readonly CatalogEntry[] = MODEL_CATALOG): CatalogEntry | undefined {
  return catalog.find((entry) => entry.model === model);
}

export function catalogPricingTable(catalog: readonly CatalogEntry[] = MODEL_CATALOG): ModelPricingTable {
  return Object.fromEntries(catalog.map((entry) => [entry.model, { inputPerMTok: entry.inputPerMTok, outputPerMTok: entry.outputPerMTok }]));
}

export function catalogEntriesForProvider(providerId: ProviderId, catalog: readonly CatalogEntry[] = MODEL_CATALOG): CatalogEntry[] {
  return catalog.filter((entry) => entry.providerId === providerId).toSorted((left, right) => tierRank(left.tier) - tierRank(right.tier));
}

export const ALL_MODEL_TIERS: readonly ModelTier[] = MODEL_TIERS;

export function describeModelProviderSetup(model: string): string {
  const entry = findCatalogEntry(model);
  return entry ? providerSetupHint(entry.providerId) : "Configure an LLM provider";
}
