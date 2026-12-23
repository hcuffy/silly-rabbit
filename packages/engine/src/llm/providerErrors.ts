import type { ProviderId, SafetyCheckDetail } from "@silly-rabbit/shared";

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

  constructor(providerId: ProviderId, model: string, checks: readonly SafetyCheckDetail[]) {
    super(`${providerId}: the provider raised ${checks.length} safety check(s) that need a human decision before the agent may continue`);
    this.name = "ProviderSafetyCheckError";
    this.providerId = providerId;
    this.model = model;
    this.checks = checks;
  }
}

export class NoProviderConfiguredError extends Error {
  constructor(purpose: string) {
    super(`No LLM provider is configured for ${purpose}. Set ANTHROPIC_API_KEY, OPENAI_API_KEY or XAI_API_KEY, or enable the Claude CLI provider.`);
    this.name = "NoProviderConfiguredError";
  }
}
