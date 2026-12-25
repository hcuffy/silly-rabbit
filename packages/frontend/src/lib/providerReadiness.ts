import type { ProviderId, ProvidersStatus } from "@silly-rabbit/shared";

type ApiKeyProviderId = Exclude<ProviderId, "claude-cli">;

export const API_KEY_PROVIDER_NAMES: Record<ApiKeyProviderId, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  xai: "xAI",
};

export const API_KEY_ENVIRONMENT_VARIABLES: Record<ApiKeyProviderId, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  xai: "XAI_API_KEY",
};

export const CLAUDE_LOGIN_ENVIRONMENT_VARIABLE = "CLAUDE_CLI_ENABLED=true";

export interface ReadinessRow {
  label: string;
  value: string;
  ready: boolean;
  fixHint?: string;
}

export interface ProviderReadiness {
  anyProviderReady: boolean;
  headline: string;
  rows: ReadinessRow[];
}

function isApiKeyProvider(providerId: ProviderId): providerId is ApiKeyProviderId {
  return providerId !== "claude-cli";
}

function describeVideoJudgeFix(status: ProvidersStatus): string {
  const videoProviders = status.providers
    .filter((provider) => provider.models.some((model) => model.supportsVideo))
    .map((provider) => provider.id)
    .filter(isApiKeyProvider);
  if (videoProviders.length === 0) {
    return "Video judging needs a provider with a video-capable model.";
  }
  const variables = videoProviders.map((providerId) => API_KEY_ENVIRONMENT_VARIABLES[providerId]);
  return `Set ${variables.join(" or ")} in .env to judge recorded video.`;
}

export function describeProviderReadiness(status: ProvidersStatus): ProviderReadiness {
  const apiProviders = status.configuredProviderIds.filter(isApiKeyProvider).map((providerId) => API_KEY_PROVIDER_NAMES[providerId]);
  const claudeReady = status.configuredProviderIds.includes("claude-cli");
  const claudeNote = status.providers.find((provider) => provider.id === "claude-cli")?.note;
  const anyProviderReady = status.configuredProviderIds.length > 0;
  const cheapestModel = status.recommendedDefault?.model;
  const apiKeyVariables = Object.values(API_KEY_ENVIRONMENT_VARIABLES).join(", ");

  return {
    anyProviderReady,
    headline: anyProviderReady
      ? `Ready${cheapestModel ? ` · cheapest model: ${cheapestModel}` : ""}`
      : "No AI provider ready · Features pillar and judging are unavailable",
    rows: [
      {
        label: "Claude Login",
        value: claudeNote ?? (claudeReady ? "Ready" : "Not enabled"),
        ready: claudeReady,
        ...(claudeReady
          ? {}
          : { fixHint: `Set ${CLAUDE_LOGIN_ENVIRONMENT_VARIABLE} in .env and run "claude auth login" to use your local Claude login.` }),
      },
      {
        label: "API keys",
        value: apiProviders.length > 0 ? apiProviders.join(", ") : "None",
        ready: apiProviders.length > 0,
        ...(apiProviders.length > 0 ? {} : { fixHint: `Or set ${apiKeyVariables} in .env.` }),
      },
      { label: "Cheapest default", value: cheapestModel ?? "None", ready: cheapestModel !== undefined },
      {
        label: "Video judge",
        value: status.videoJudgeReady ? "Ready" : "Unavailable",
        ready: status.videoJudgeReady,
        ...(status.videoJudgeReady || !anyProviderReady ? {} : { fixHint: describeVideoJudgeFix(status) }),
      },
    ],
  };
}
