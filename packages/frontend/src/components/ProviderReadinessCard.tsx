import { useState } from "react";
import { describeProviderReadiness } from "../lib/providerReadiness.js";
import { useProvidersStatus } from "../lib/providerQueries.js";

export function ProviderReadinessCard() {
  const statusQuery = useProvidersStatus();
  const [expanded, setExpanded] = useState(false);

  if (statusQuery.isPending) {
    return <p className="field-note">Checking providers…</p>;
  }
  if (statusQuery.isError) {
    return <p className="field-note">Provider status is unavailable; the server will route automatically.</p>;
  }

  const readiness = describeProviderReadiness(statusQuery.data);
  const showDetails = expanded || !readiness.anyProviderReady;
  const fixHints = readiness.rows.filter((row) => row.fixHint !== undefined);

  return (
    <section className="provider-readiness" aria-label="Provider readiness">
      <div className="provider-readiness__bar">
        <span className={`provider-readiness__dot provider-readiness__dot--${readiness.anyProviderReady ? "ready" : "missing"}`} aria-hidden="true" />
        <span className="provider-readiness__headline">{readiness.headline}</span>
        {readiness.anyProviderReady && (
          <button
            type="button"
            className="provider-readiness__toggle"
            aria-expanded={expanded}
            aria-controls="provider-readiness-details"
            onClick={() => setExpanded((value) => !value)}>
            {expanded ? "Hide details" : "Details"}
          </button>
        )}
      </div>
      {showDetails && (
        <div id="provider-readiness-details" className="provider-readiness__details">
          <ul className="provider-pills" aria-label="Provider status">
            {readiness.rows.map((row) => (
              <li key={row.label} className={`status-badge status-badge--${row.ready ? "completed" : "pending"}`}>
                {row.label}: {row.value}
              </li>
            ))}
          </ul>
          {fixHints.map((row) => (
            <p key={row.label} className="provider-readiness__hint">
              <strong>{row.label}:</strong> {row.fixHint}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
