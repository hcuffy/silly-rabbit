import { PROVIDER_IDS, type RoutingPreference } from "@silly-rabbit/shared";
import { AUTO_ROUTING_LABEL, PROVIDER_LABELS } from "../lib/providerLabels.js";
import { useProvidersStatus } from "../lib/providerQueries.js";
import { FieldHint } from "./FieldHint.js";

interface RoutingSelectProps {
  id?: string;
  value: RoutingPreference;
  onChange: (value: RoutingPreference) => void;
  showReadinessNotes?: boolean;
}

export function RoutingSelect({ id = "routing", value, onChange, showReadinessNotes = true }: RoutingSelectProps) {
  const statusQuery = useProvidersStatus();
  const status = statusQuery.data;
  const configured = new Set(status?.configuredProviderIds ?? []);
  const recommendedDefault = status?.recommendedDefault;

  return (
    <>
      <div className="field-label">
        <label htmlFor={id}>AI provider</label>
        <FieldHint
          text={
            "Auto routes routine navigation to the cheapest configured model and escalates to a stronger one only when the run gets stuck " +
            "or a finding needs judging. Pick a provider to pin the run to it. Keys are configured on the server and never shown here."
          }
        />
      </div>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value as RoutingPreference)}>
        <option value="auto">{AUTO_ROUTING_LABEL}</option>
        {PROVIDER_IDS.map((providerId) => (
          <option key={providerId} value={providerId} disabled={status !== undefined && !configured.has(providerId)}>
            {PROVIDER_LABELS[providerId]}
            {status !== undefined && !configured.has(providerId) ? " — not configured" : ""}
          </option>
        ))}
      </select>
      {showReadinessNotes && statusQuery.isError && (
        <p className="field-note">Provider status is unavailable; the server will route automatically.</p>
      )}
      {showReadinessNotes && status && status.configuredProviderIds.length === 0 && (
        <p className="field-note">No LLM provider is configured on the server. Smoke runs work without one; agent runs and judging need one.</p>
      )}
      {showReadinessNotes && recommendedDefault && value === "auto" && (
        <p className="field-note">
          Routine steps start on {recommendedDefault.model} ({PROVIDER_LABELS[recommendedDefault.providerId]}).
        </p>
      )}
    </>
  );
}
