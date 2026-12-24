import type { Finding } from "@silly-rabbit/shared";
import { EvidenceDiff } from "./EvidenceDiff.js";

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export function describeEvidence(finding: Finding): string | undefined {
  const { evidence, audit } = finding;
  const parts: string[] = [];
  if (audit) {
    parts.push("audit details");
  }
  if (evidence.consoleMessages && evidence.consoleMessages.length > 0) {
    parts.push(pluralize(evidence.consoleMessages.length, "console message"));
  }
  if (evidence.networkErrors && evidence.networkErrors.length > 0) {
    parts.push(pluralize(evidence.networkErrors.length, "network error"));
  }
  if (evidence.ariaSnapshot) {
    parts.push(evidence.ariaSnapshotBefore ? "page structure diff" : "page structure");
  }
  return parts.length > 0 ? parts.join(", ") : undefined;
}

export function FindingEvidencePanel({ finding }: { finding: Finding }) {
  const { evidence, audit } = finding;
  const description = describeEvidence(finding);
  if (description === undefined) {
    return <p className="finding-card__evidence">No evidence recorded.</p>;
  }

  return (
    <details className="finding-card__evidence-details">
      <summary>Evidence · {description}</summary>
      {audit && (
        <dl className="finding-card__evidence-audit">
          <dt>Rule id</dt>
          <dd>
            <code>{audit.rule}</code>
          </dd>
          <dt>Page origin</dt>
          <dd>{audit.origin}</dd>
        </dl>
      )}
      {evidence.consoleMessages && evidence.consoleMessages.length > 0 && (
        <>
          <h4>Console messages</h4>
          <ul className="finding-card__evidence-list">
            {evidence.consoleMessages.map((message, index) => (
              <li key={`${index}-${message}`}>
                <code>{message}</code>
              </li>
            ))}
          </ul>
        </>
      )}
      {evidence.networkErrors && evidence.networkErrors.length > 0 && (
        <>
          <h4>Network errors</h4>
          <ul className="finding-card__evidence-list">
            {evidence.networkErrors.map((networkError, index) => (
              <li key={`${index}-${networkError.url}`}>
                <code>
                  {networkError.method ?? "GET"} {networkError.url} → {networkError.status}
                </code>
              </li>
            ))}
          </ul>
        </>
      )}
      {evidence.ariaSnapshot && evidence.ariaSnapshotBefore && <EvidenceDiff before={evidence.ariaSnapshotBefore} after={evidence.ariaSnapshot} />}
      {evidence.ariaSnapshot && !evidence.ariaSnapshotBefore && (
        <>
          <h4>Page structure</h4>
          <pre className="finding-card__evidence-snapshot">{evidence.ariaSnapshot}</pre>
        </>
      )}
    </details>
  );
}
