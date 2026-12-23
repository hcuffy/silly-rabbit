import type { ModelTier, ProviderId, ProviderSelection, RoutingPreference } from "@silly-rabbit/shared";
import { ALL_MODEL_TIERS, blendedCostPerMTok, catalogEntriesForProvider, providerOrder, tierRank, type CatalogEntry } from "./modelCatalog.js";

export const STUCK_ESCALATION_THRESHOLD = 2;

export type RoutingPurpose = "navigation" | "judgment";

export interface RoutingRequest {
  purpose: RoutingPurpose;
  consecutiveFailures?: number;
  requiresVision?: boolean;
}

export interface ModelRouter {
  readonly preference: RoutingPreference;
  readonly configuredProviderIds: readonly ProviderId[];
  select(request: RoutingRequest): ProviderSelection | undefined;
  selectForTier(tier: ModelTier, requiresVision?: boolean): ProviderSelection | undefined;
  availableTiers(): ModelTier[];
}

export function tierForRequest(request: RoutingRequest): ModelTier {
  if (request.purpose === "judgment") {
    return "standard";
  }
  const failures = request.consecutiveFailures ?? 0;
  if (failures >= STUCK_ESCALATION_THRESHOLD * 2) {
    return "judge";
  }
  return failures >= STUCK_ESCALATION_THRESHOLD ? "standard" : "fast";
}

function bestEntryForTier(providerId: ProviderId, tier: ModelTier, requiresVision: boolean): CatalogEntry | undefined {
  const usable = catalogEntriesForProvider(providerId).filter((entry) => !requiresVision || entry.supportsVision);
  const atOrAbove = usable.find((entry) => tierRank(entry.tier) >= tierRank(tier));
  return atOrAbove ?? usable.at(-1);
}

function compareCandidates(left: CatalogEntry, right: CatalogEntry): number {
  const costDifference = blendedCostPerMTok(left) - blendedCostPerMTok(right);
  if (costDifference !== 0) {
    return costDifference;
  }
  return providerOrder(left.providerId) - providerOrder(right.providerId);
}

function toSelection(entry: CatalogEntry): ProviderSelection {
  return { providerId: entry.providerId, model: entry.model, tier: entry.tier };
}

export function createModelRouter(configuredProviderIds: readonly ProviderId[], preference: RoutingPreference = "auto"): ModelRouter {
  const eligibleProviderIds = preference === "auto" ? configuredProviderIds : configuredProviderIds.filter((providerId) => providerId === preference);

  function selectForTier(tier: ModelTier, requiresVision = false): ProviderSelection | undefined {
    const available = eligibleProviderIds
      .map((providerId) => bestEntryForTier(providerId, tier, requiresVision))
      .filter((entry): entry is CatalogEntry => entry !== undefined);
    const genuine = available.filter((entry) => tierRank(entry.tier) >= tierRank(tier));
    const candidates = genuine.length > 0 ? genuine : available;
    const cheapest = candidates.toSorted(compareCandidates)[0];
    return cheapest ? toSelection(cheapest) : undefined;
  }

  return {
    preference,
    configuredProviderIds: eligibleProviderIds,
    select: (request) => selectForTier(tierForRequest(request), request.requiresVision ?? false),
    selectForTier,
    availableTiers: () =>
      ALL_MODEL_TIERS.filter((tier) => eligibleProviderIds.some((providerId) => bestEntryForTier(providerId, tier, false)?.tier === tier)),
  };
}
