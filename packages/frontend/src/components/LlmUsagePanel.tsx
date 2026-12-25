import type { LlmUsageSummary } from "@silly-rabbit/shared";
import { describeRouting, PROVIDER_LABELS } from "../lib/providerLabels.js";

const NUMBER_FORMAT = new Intl.NumberFormat("en-US");

export function LlmUsagePanel({ usage }: { usage: LlmUsageSummary }) {
  return (
    <section className="llm-usage" aria-label="Model usage">
      <h3>Model usage</h3>
      <p className="finding-stats">
        Routing: {describeRouting(usage.routing)} · {NUMBER_FORMAT.format(usage.totalInputTokens)} input tokens ·{" "}
        {NUMBER_FORMAT.format(usage.totalOutputTokens)} output tokens
      </p>
      {usage.entries.length === 0 ? (
        <p>No LLM calls were made for this run.</p>
      ) : (
        <div className="llm-usage__scroll" role="region" aria-label="Model usage table" tabIndex={0}>
          <table className="llm-usage__table">
            <thead>
              <tr>
                <th scope="col">Provider</th>
                <th scope="col">Model</th>
                <th scope="col">Calls</th>
                <th scope="col">Input tokens</th>
                <th scope="col">Output tokens</th>
                <th scope="col">Cost</th>
              </tr>
            </thead>
            <tbody>
              {usage.entries.map((entry) => (
                <tr key={`${entry.providerId}:${entry.model}`}>
                  <td>{PROVIDER_LABELS[entry.providerId]}</td>
                  <td>{entry.model}</td>
                  <td>{entry.calls}</td>
                  <td>{NUMBER_FORMAT.format(entry.inputTokens)}</td>
                  <td>{NUMBER_FORMAT.format(entry.outputTokens)}</td>
                  <td>${entry.costUsd.toFixed(4)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
