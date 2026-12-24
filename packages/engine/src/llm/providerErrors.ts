import type { ProviderId, SafetyCheckDetail } from "@silly-rabbit/shared";

export interface ProviderTokenUsage {
  input_tokens: number;
  output_tokens: number;
}

export interface SafetyCheckErrorDetails {
  checks: readonly SafetyCheckDetail[];
  usage?: ProviderTokenUsage;
}

const PROVIDER_SETUP_HINTS: Record<ProviderId, string> = {
  anthropic: "Set ANTHROPIC_API_KEY",
  openai: "Set OPENAI_API_KEY",
  xai: "Set XAI_API_KEY",
  "claude-cli": "Log in to the Claude CLI",
};

export function providerSetupHint(providerId: ProviderId): string {
  return PROVIDER_SETUP_HINTS[providerId];
}

export class ProviderUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderUnavailableError";
  }
}

export class ProviderRequestError extends Error {
  readonly providerId: ProviderId;
  readonly httpStatus?: number;

  constructor(providerId: ProviderId, message: string, httpStatus?: number) {
    super(`${providerId}: ${message}`);
    this.name = "ProviderRequestError";
    this.providerId = providerId;
    this.httpStatus = httpStatus;
  }
}

export class ProviderSafetyCheckError extends Error {
  readonly providerId: ProviderId;
  readonly model: string;
  readonly checks: readonly SafetyCheckDetail[];
  readonly usage?: ProviderTokenUsage;

  constructor(providerId: ProviderId, model: string, details: SafetyCheckErrorDetails) {
    const { checks, usage } = details;
    super(`${providerId}: the provider raised ${checks.length} safety check(s) that need a human decision before the agent may continue`);
    this.name = "ProviderSafetyCheckError";
    this.providerId = providerId;
    this.model = model;
    this.checks = checks;
    this.usage = usage;
  }
}

export class NoProviderConfiguredError extends Error {
  constructor(purpose: string) {
    super(`No LLM provider is configured for ${purpose}. Set ANTHROPIC_API_KEY, OPENAI_API_KEY or XAI_API_KEY, or enable the Claude CLI provider.`);
    this.name = "NoProviderConfiguredError";
  }
}
