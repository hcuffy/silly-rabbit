import {
  DEFAULT_ROUTING_PREFERENCE,
  PROVIDER_IDS,
  type LlmUsageSummary,
  type ProviderId,
  type ProvidersStatus,
  type RoutingPreference,
} from "@silly-rabbit/shared";
import { DEFAULT_OPUS_MODEL, DEFAULT_SONNET_MODEL, type AnthropicVisionLike, type ModelPricingTable } from "../judge.js";
import { createClaudeCliClient, type ClaudeCliRunner } from "./claudeCliClient.js";
import { catalogEntriesForProvider, catalogPricingTable } from "./modelCatalog.js";
import { createModelRouter, type ModelRouter } from "./modelRouter.js";
import { createOpenAiCompatibleClient } from "./openAiCompatibleClient.js";
import {
  createCachedProbe,
  detectConfiguredProviders,
  probeClaudeCli,
  readProviderCredentials,
  type ClaudeCliProbe,
  type ProviderCredentials,
} from "./providerAvailability.js";
import { createRoutedClient, type ProviderClients } from "./routedClient.js";
import { UsageLedger } from "./usageLedger.js";

const OPENAI_BASE_URL = "https://api.openai.com/v1";
const XAI_BASE_URL = "https://api.x.ai/v1";

export interface LlmRuntimeOptions {
  environment: NodeJS.ProcessEnv;
  anthropicClientFactory: (apiKey: string) => AnthropicVisionLike;
  fetchImplementation?: typeof fetch;
  claudeCliRunner?: ClaudeCliRunner;
  claudeCliProbe?: ClaudeCliProbe;
}

export interface RoutedLlm {
  router: ModelRouter;
  clientFactory: () => AnthropicVisionLike;
  pricing: ModelPricingTable;
  judgeModels: { standard: string; escalation: string };
  usageSummary(): LlmUsageSummary;
}

export interface LlmRuntime {
  status(): Promise<ProvidersStatus>;
  createRouted(preference?: RoutingPreference): Promise<RoutedLlm>;
}

function buildClients(credentials: ProviderCredentials, configured: readonly ProviderId[], options: LlmRuntimeOptions): ProviderClients {
  const clients: ProviderClients = {};
  const { anthropicApiKey, openAiApiKey, xaiApiKey } = credentials;
  if (configured.includes("anthropic") && anthropicApiKey) {
    clients.anthropic = options.anthropicClientFactory(anthropicApiKey);
  }
  if (configured.includes("openai") && openAiApiKey) {
    clients.openai = createOpenAiCompatibleClient({
      providerId: "openai",
      baseUrl: OPENAI_BASE_URL,
      apiKey: openAiApiKey,
      fetchImplementation: options.fetchImplementation,
    });
  }
  if (configured.includes("xai") && xaiApiKey) {
    clients.xai = createOpenAiCompatibleClient({
      providerId: "xai",
      baseUrl: XAI_BASE_URL,
      apiKey: xaiApiKey,
      fetchImplementation: options.fetchImplementation,
    });
  }
  if (configured.includes("claude-cli")) {
    clients["claude-cli"] = createClaudeCliClient({ executable: credentials.claudeCliExecutable, runner: options.claudeCliRunner });
  }
  return clients;
}

export function createLlmRuntime(options: LlmRuntimeOptions): LlmRuntime {
  const credentials = readProviderCredentials(options.environment);
  const probe = createCachedProbe(options.claudeCliProbe ?? probeClaudeCli);

  return {
    async status() {
      const configured = await detectConfiguredProviders(credentials, probe);
      const router = createModelRouter(configured, DEFAULT_ROUTING_PREFERENCE);
      return {
        providers: PROVIDER_IDS.map((id) => ({
          id,
          configured: configured.includes(id),
          models: catalogEntriesForProvider(id).map(({ tier, model, supportsVision, supportsVideo }) => ({
            tier,
            model,
            supportsVision,
            supportsVideo,
          })),
        })),
        configuredProviderIds: configured,
        availableTiers: router.availableTiers(),
        defaultPick: router.selectForTier("fast") ?? null,
      };
    },

    async createRouted(preference = DEFAULT_ROUTING_PREFERENCE) {
      const configured = await detectConfiguredProviders(credentials, probe);
      const router = createModelRouter(configured, preference);
      const ledger = new UsageLedger();
      return {
        router,
        clientFactory: () => createRoutedClient({ clients: buildClients(credentials, router.configuredProviderIds, options), ledger }),
        pricing: catalogPricingTable(),
        judgeModels: {
          standard: router.selectForTier("standard")?.model ?? DEFAULT_SONNET_MODEL,
          escalation: router.selectForTier("judge")?.model ?? DEFAULT_OPUS_MODEL,
        },
        usageSummary: () => ledger.summary(preference),
      };
    },
  };
}
