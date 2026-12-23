import type { ProviderId, RoutingPreference } from "@silly-rabbit/shared";

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  anthropic: "Anthropic (API key)",
  openai: "OpenAI (API key)",
  xai: "xAI Grok (API key)",
  "claude-cli": "Claude CLI (local login)",
};

export const AUTO_ROUTING_LABEL = "Auto (cheapest first)";

export function describeRouting(routing: RoutingPreference): string {
  return routing === "auto" ? AUTO_ROUTING_LABEL : PROVIDER_LABELS[routing];
}
