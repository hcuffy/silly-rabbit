import {
  DEFAULT_ROUTING_PREFERENCE,
  PROVIDER_IDS,
  type LlmUsageSummary,
  type ProviderId,
  type ProvidersStatus,
  type RoutingPreference,
} from "@silly-rabbit/shared";
import { DEFAULT_OPUS_MODEL, DEFAULT_SONNET_MODEL, type AnthropicMediaLike, type AnthropicVisionLike, type ModelPricingTable } from "../judge.js";
import { adaptVisionClient } from "./visionClientAdapter.js";
import { createClaudeCliClient, type ClaudeCliRunner } from "./claudeCliClient.js";
import { catalogEntriesForProvider, catalogPricingTable, MODEL_CATALOG } from "./modelCatalog.js";
import { createModelRouter, type ModelRouter } from "./modelRouter.js";
import { createOpenAiCompatibleClient } from "./openAiCompatibleClient.js";
import {
  applyPricingOverrides,
  parsePricingOverrides,
  PRICING_OVERRIDES_ENVIRONMENT_VARIABLE,
  validatePricingOverrides,
} from "./pricingOverrides.js";
import {
  createCachedProbe,
  detectConfiguredProviders,
  probeClaudeCli,
  readProviderCredentials,
  UNVERIFIED_LOGIN_NOTE,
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
  pricingOverrides?: ModelPricingTable;
}

export interface RoutedLlm {
  router: ModelRouter;
  clientFactory: () => AnthropicMediaLike;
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
    clients.anthropic = adaptVisionClient(options.anthropicClientFactory(anthropicApiKey));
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
  const pricingOverrides = options.pricingOverrides
    ? validatePricingOverrides(options.pricingOverrides)
    : parsePricingOverrides(options.environment[PRICING_OVERRIDES_ENVIRONMENT_VARIABLE]);
  const catalog = applyPricingOverrides(MODEL_CATALOG, pricingOverrides);
  const probe = createCachedProbe(options.claudeCliProbe ?? probeClaudeCli);

  return {
    async status() {
      const configured = await detectConfiguredProviders(credentials, probe);
      const router = createModelRouter(configured, DEFAULT_ROUTING_PREFERENCE, catalog);
      const isLoginUnverified = configured.includes("claude-cli") && (await probe(credentials.claudeCliExecutable)) === "unverified";
      const configuredEntries = configured.flatMap((id) => catalogEntriesForProvider(id, catalog));
      return {
        providers: PROVIDER_IDS.map((id) => ({
          id,
          configured: configured.includes(id),
          ...(id === "claude-cli" && isLoginUnverified ? { note: UNVERIFIED_LOGIN_NOTE } : {}),
          models: catalogEntriesForProvider(id, catalog).map(({ tier, model, supportsVision, supportsVideo }) => ({
            tier,
            model,
            supportsVision,
            supportsVideo,
          })),
        })),
        configuredProviderIds: configured,
        availableTiers: router.availableTiers(),
        recommendedDefault: router.selectForTier("fast") ?? null,
        videoJudgeReady: configuredEntries.some((entry) => entry.supportsVideo),
      };
    },

    async createRouted(preference = DEFAULT_ROUTING_PREFERENCE) {
      const configured = await detectConfiguredProviders(credentials, probe);
      const router = createModelRouter(configured, preference, catalog);
      const ledger = new UsageLedger();
      return {
        router,
        clientFactory: () => createRoutedClient({ clients: buildClients(credentials, router.configuredProviderIds, options), ledger, catalog }),
        pricing: catalogPricingTable(catalog),
        judgeModels: {
          standard: router.selectForTier("standard")?.model ?? DEFAULT_SONNET_MODEL,
          escalation: router.selectForTier("judge")?.model ?? DEFAULT_OPUS_MODEL,
        },
        usageSummary: () => ledger.summary(preference),
      };
    },
  };
}
