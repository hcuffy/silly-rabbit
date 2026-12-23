import type { ProviderId } from "@silly-rabbit/shared";

export class ProviderUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderUnavailableError";
  }
}

export class ProviderRequestError extends Error {
  readonly providerId: ProviderId;

  constructor(providerId: ProviderId, message: string) {
    super(`${providerId}: ${message}`);
    this.name = "ProviderRequestError";
    this.providerId = providerId;
  }
}

export class NoProviderConfiguredError extends Error {
  constructor(purpose: string) {
    super(`No LLM provider is configured for ${purpose}. Set ANTHROPIC_API_KEY, OPENAI_API_KEY or XAI_API_KEY, or enable the Claude CLI provider.`);
    this.name = "NoProviderConfiguredError";
  }
}
