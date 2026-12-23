import type { RoutingPreference, RunMode } from "@silly-rabbit/shared";
import type { RunLlmDeps } from "./runLlm.js";

export interface RoutingRequest {
  mode: RunMode;
  routing?: RoutingPreference;
}

export async function describeRoutingProblem(deps: RunLlmDeps, request: RoutingRequest): Promise<string | undefined> {
  const { mode, routing } = request;
  if (!deps.llmRuntime) {
    return mode === "agent" ? "agent mode needs LLM routing, which is not configured on this server" : undefined;
  }
  const { configuredProviderIds } = await deps.llmRuntime.status();
  if (routing !== undefined && routing !== "auto" && !configuredProviderIds.includes(routing)) {
    return `provider "${routing}" is not configured on this server`;
  }
  if (mode === "agent" && configuredProviderIds.length === 0) {
    return "agent mode needs at least one configured LLM provider (set ANTHROPIC_API_KEY, OPENAI_API_KEY or XAI_API_KEY, or enable the Claude CLI)";
  }
  return undefined;
}
