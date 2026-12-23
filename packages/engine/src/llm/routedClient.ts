import type { ProviderId } from "@silly-rabbit/shared";
import { computeCostUsd, type AnthropicVisionLike } from "../judge.js";
import { catalogPricingTable, findCatalogEntry } from "./modelCatalog.js";
import { ProviderUnavailableError } from "./providerErrors.js";
import type { UsageLedger } from "./usageLedger.js";

export type ProviderClients = Partial<Record<ProviderId, AnthropicVisionLike>>;

export interface RoutedClientOptions {
  clients: ProviderClients;
  ledger: UsageLedger;
}

export function createRoutedClient(options: RoutedClientOptions): AnthropicVisionLike {
  const pricing = catalogPricingTable();
  return {
    messages: {
      create: async (parameters) => {
        const entry = findCatalogEntry(parameters.model);
        if (!entry) {
          throw new ProviderUnavailableError(`Model "${parameters.model}" is not in the routing catalog.`);
        }
        const client = options.clients[entry.providerId];
        if (!client) {
          throw new ProviderUnavailableError(`Provider "${entry.providerId}" is not configured, so model "${entry.model}" cannot be used.`);
        }
        const response = await client.messages.create(parameters);
        options.ledger.record({
          providerId: entry.providerId,
          model: entry.model,
          inputTokens: response.usage.input_tokens,
          outputTokens: response.usage.output_tokens,
          costUsd: computeCostUsd(entry.model, response.usage, pricing),
        });
        return response;
      },
    },
  };
}
