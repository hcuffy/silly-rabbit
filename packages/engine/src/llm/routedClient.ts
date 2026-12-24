import type { ProviderId } from "@silly-rabbit/shared";
import { computeCostUsd, type AnthropicMediaLike } from "../judge.js";
import { catalogPricingTable, findCatalogEntry, MODEL_CATALOG, type CatalogEntry } from "./modelCatalog.js";
import { ProviderSafetyCheckError, ProviderUnavailableError, type ProviderTokenUsage } from "./providerErrors.js";
import type { UsageLedger } from "./usageLedger.js";

export type ProviderClients = Partial<Record<ProviderId, AnthropicMediaLike>>;

export interface RoutedClientOptions {
  clients: ProviderClients;
  ledger: UsageLedger;
  catalog?: readonly CatalogEntry[];
}

type CreateParameters = Parameters<AnthropicMediaLike["messages"]["create"]>[0];

const PROVIDERS_ACCEPTING_SAFETY_ACKNOWLEDGEMENT: readonly ProviderId[] = ["openai"];

function forwardedParameters(providerId: ProviderId, parameters: CreateParameters): CreateParameters {
  if (PROVIDERS_ACCEPTING_SAFETY_ACKNOWLEDGEMENT.includes(providerId) || parameters.acknowledgedSafetyChecks === undefined) {
    return parameters;
  }
  const withoutAcknowledgement: CreateParameters = { ...parameters };
  delete withoutAcknowledgement.acknowledgedSafetyChecks;
  return withoutAcknowledgement;
}

export function createRoutedClient(options: RoutedClientOptions): AnthropicMediaLike {
  const catalog = options.catalog ?? MODEL_CATALOG;
  const pricing = catalogPricingTable(catalog);
  return {
    messages: {
      create: async (parameters) => {
        const entry = findCatalogEntry(parameters.model, catalog);
        if (!entry) {
          throw new ProviderUnavailableError(`Model "${parameters.model}" is not in the routing catalog.`);
        }
        const client = options.clients[entry.providerId];
        if (!client) {
          throw new ProviderUnavailableError(`Provider "${entry.providerId}" is not configured, so model "${entry.model}" cannot be used.`);
        }
        const record = (usage: ProviderTokenUsage): void =>
          options.ledger.record({
            providerId: entry.providerId,
            model: entry.model,
            inputTokens: usage.input_tokens,
            outputTokens: usage.output_tokens,
            costUsd: computeCostUsd(entry.model, usage, pricing),
          });
        try {
          const response = await client.messages.create(forwardedParameters(entry.providerId, parameters));
          record(response.usage);
          return response;
        } catch (error) {
          if (error instanceof ProviderSafetyCheckError && error.usage) {
            record(error.usage);
          }
          throw error;
        }
      },
    },
  };
}
