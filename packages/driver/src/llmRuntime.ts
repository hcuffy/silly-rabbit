import Anthropic from "@anthropic-ai/sdk";
import { createLlmRuntime, type LlmRuntime } from "@silly-rabbit/engine";

export function createDefaultLlmRuntime(environment: NodeJS.ProcessEnv = process.env): LlmRuntime {
  return createLlmRuntime({ environment, anthropicClientFactory: (apiKey) => new Anthropic({ apiKey }) });
}
