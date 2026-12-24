import type { Finding, PerformanceSummary } from "@silly-rabbit/shared";

const NUMBER_FORMAT = new Intl.NumberFormat("en-US");

function formatMilliseconds(value: number | undefined): string {
  return value === undefined ? "n/a" : `${NUMBER_FORMAT.format(Math.round(value))} ms`;
}

function formatLayoutShift(value: number | undefined): string {
  return value === undefined ? "n/a" : value.toFixed(3);
}

function countBySeverity(findings: readonly Finding[], severity: Finding["severity"]): number {
  return findings.filter((finding) => finding.severity === severity).length;
}

interface AuditSummaryPanelProps {
  findings: readonly Finding[];
  performanceSummary?: PerformanceSummary;
}

export function AuditSummaryPanel({ findings, performanceSummary }: AuditSummaryPanelProps) {
  const securityFindings = findings.filter((finding) => finding.type === "SECURITY" && (finding.status === "NEW" || finding.status === "RECURRING"));
  if (securityFindings.length === 0 && !performanceSummary) {
    return null;
  }

  return (
    <section className="audit-summary" aria-label="Security and performance summary">
      <h3>Security &amp; performance</h3>
      <p className="finding-stats">
        Security: {securityFindings.length} finding(s) · {countBySeverity(securityFindings, "HIGH")} high ·{" "}
        {countBySeverity(securityFindings, "MEDIUM")} medium · {countBySeverity(securityFindings, "LOW")} low
      </p>
      {performanceSummary && (
        <dl className="audit-summary__metrics">
          <div>
            <dt>Pages measured</dt>
            <dd>{performanceSummary.pagesMeasured}</dd>
          </div>
          <div>
            <dt>Worst TTFB</dt>
            <dd>{formatMilliseconds(performanceSummary.worstTtfbMs)}</dd>
          </div>
          <div>
            <dt>Worst FCP</dt>
            <dd>{formatMilliseconds(performanceSummary.worstFcpMs)}</dd>
          </div>
          <div>
            <dt>Worst LCP</dt>
            <dd>{formatMilliseconds(performanceSummary.worstLcpMs)}</dd>
          </div>
          <div>
            <dt>Worst CLS</dt>
            <dd>{formatLayoutShift(performanceSummary.worstCls)}</dd>
          </div>
          <div>
            <dt>Slow requests</dt>
            <dd>{performanceSummary.slowRequestCount}</dd>
          </div>
          <div>
            <dt>Oversized assets</dt>
            <dd>{performanceSummary.oversizedAssetCount}</dd>
          </div>
          <div>
            <dt>Failed subresources</dt>
            <dd>{performanceSummary.failedSubresourceCount}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}
