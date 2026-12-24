import type { ProviderId, ProvidersStatus } from "@silly-rabbit/shared";
import { useProvidersStatus } from "../lib/providerQueries.js";

const API_KEY_PROVIDER_NAMES: Record<Exclude<ProviderId, "claude-cli">, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  xai: "xAI",
};

interface Pill {
  label: string;
  value: string;
  tone: "completed" | "pending";
}

function describePills(status: ProvidersStatus): Pill[] {
  const apiProviders = status.configuredProviderIds.flatMap((providerId) => (providerId === "claude-cli" ? [] : API_KEY_PROVIDER_NAMES[providerId]));
  const claudeReady = status.configuredProviderIds.includes("claude-cli");
  return [
    { label: "Claude Login", value: claudeReady ? "Ready" : "Not enabled", tone: claudeReady ? "completed" : "pending" },
    { label: "API keys", value: apiProviders.length > 0 ? apiProviders.join(", ") : "None", tone: apiProviders.length > 0 ? "completed" : "pending" },
    {
      label: "Cheapest default",
      value: status.recommendedDefault?.model ?? "None",
      tone: status.recommendedDefault ? "completed" : "pending",
    },
    { label: "Video judge", value: status.videoJudgeReady ? "Ready" : "Unavailable", tone: status.videoJudgeReady ? "completed" : "pending" },
  ];
}

export function ProviderStatusPills() {
  const statusQuery = useProvidersStatus();

  if (statusQuery.isPending) {
    return <p className="field-note">Checking providers…</p>;
  }
  if (statusQuery.isError) {
    return <p className="field-note">Provider status is unavailable; the server will route automatically.</p>;
  }

  return (
    <ul className="provider-pills" aria-label="Provider status">
      {describePills(statusQuery.data).map((pill) => (
        <li key={pill.label} className={`status-badge status-badge--${pill.tone}`}>
          {pill.label}: {pill.value}
        </li>
      ))}
    </ul>
  );
}
