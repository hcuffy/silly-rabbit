import { PROVIDER_IDS, type RoutingPreference } from "@silly-rabbit/shared";
import { AUTO_ROUTING_LABEL, PROVIDER_LABELS } from "../lib/providerLabels.js";
import { useProvidersStatus } from "../lib/providerQueries.js";
import { FieldHint } from "./FieldHint.js";

interface RoutingSelectProps {
  value: RoutingPreference;
  onChange: (value: RoutingPreference) => void;
}

export function RoutingSelect({ value, onChange }: RoutingSelectProps) {
  const statusQuery = useProvidersStatus();
  const status = statusQuery.data;
  const configured = new Set(status?.configuredProviderIds ?? []);
  const defaultPick = status?.defaultPick;

  return (
    <>
      <div className="field-label">
        <label htmlFor="routing">AI provider</label>
        <FieldHint
          text={
            "Auto routes routine navigation to the cheapest configured model and escalates to a stronger one only when the run gets stuck " +
            "or a finding needs judging. Pick a provider to pin the run to it. Keys are configured on the server and never shown here."
          }
        />
      </div>
      <select id="routing" value={value} onChange={(event) => onChange(event.target.value as RoutingPreference)}>
        <option value="auto">{AUTO_ROUTING_LABEL}</option>
        {PROVIDER_IDS.map((providerId) => (
          <option key={providerId} value={providerId} disabled={status !== undefined && !configured.has(providerId)}>
            {PROVIDER_LABELS[providerId]}
            {status !== undefined && !configured.has(providerId) ? " — not configured" : ""}
          </option>
        ))}
      </select>
      {statusQuery.isError && <p className="field-note">Provider status is unavailable; the server will route automatically.</p>}
      {status && status.configuredProviderIds.length === 0 && (
        <p className="field-note">No LLM provider is configured on the server. Smoke runs work without one; agent runs and judging need one.</p>
      )}
      {defaultPick && value === "auto" && (
        <p className="field-note">
          Routine steps start on {defaultPick.model} ({PROVIDER_LABELS[defaultPick.providerId]}).
        </p>
      )}
    </>
  );
}
