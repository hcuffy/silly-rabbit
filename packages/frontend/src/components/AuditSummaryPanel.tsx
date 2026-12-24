import type { Finding, PerformanceSummary } from "@silly-rabbit/shared";
import { FINDING_SEVERITY_LABELS } from "../lib/findingLabels.js";
import { isOpenFinding } from "../lib/findingFilters.js";
import type { WebVitalMetric } from "../lib/webVitals.js";
import { WebVitalBadge } from "./WebVitalBadge.js";

const NUMBER_FORMAT = new Intl.NumberFormat("en-US");
const SECURITY_SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;

function formatMilliseconds(value: number | undefined): string {
  return value === undefined ? "n/a" : `${NUMBER_FORMAT.format(Math.round(value))} ms`;
}

function formatLayoutShift(value: number | undefined): string {
  return value === undefined ? "n/a" : value.toFixed(3);
}

interface VitalTileProps {
  label: string;
  metric: WebVitalMetric;
  value: number | undefined;
  display: string;
}

function VitalTile({ label, metric, value, display }: VitalTileProps) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <span>{display}</span> <WebVitalBadge metric={metric} value={value} />
      </dd>
    </div>
  );
}

function CountTile({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

interface AuditSummaryPanelProps {
  findings: readonly Finding[];
  performanceSummary?: PerformanceSummary;
}

export function AuditSummaryPanel({ findings, performanceSummary }: AuditSummaryPanelProps) {
  const securityFindings = findings.filter((finding) => finding.type === "SECURITY" && isOpenFinding(finding));
  if (securityFindings.length === 0 && !performanceSummary) {
    return null;
  }

  return (
    <section className="audit-summary" aria-label="Security and performance summary">
      <h3>Security &amp; performance</h3>
      <div className="audit-summary__security">
        <span className="finding-stats">Security: {securityFindings.length} open finding(s)</span>
        <ul className="severity-chips" aria-label="Security findings by severity">
          {SECURITY_SEVERITIES.map((severity) => {
            const count = securityFindings.filter((finding) => finding.severity === severity).length;
            const emptyClass = count === 0 ? " severity-chips__chip--empty" : "";
            return (
              <li key={severity} className={`severity-chips__chip severity-chips__chip--${severity.toLowerCase()}${emptyClass}`}>
                {FINDING_SEVERITY_LABELS[severity]} {count}
              </li>
            );
          })}
        </ul>
      </div>
      {performanceSummary && (
        <dl className="audit-summary__metrics">
          <CountTile label="Pages measured" value={performanceSummary.pagesMeasured} />
          <VitalTile
            label="Worst TTFB"
            metric="ttfb"
            value={performanceSummary.worstTtfbMs}
            display={formatMilliseconds(performanceSummary.worstTtfbMs)}
          />
          <VitalTile
            label="Worst FCP"
            metric="fcp"
            value={performanceSummary.worstFcpMs}
            display={formatMilliseconds(performanceSummary.worstFcpMs)}
          />
          <VitalTile
            label="Worst LCP"
            metric="lcp"
            value={performanceSummary.worstLcpMs}
            display={formatMilliseconds(performanceSummary.worstLcpMs)}
          />
          <VitalTile label="Worst CLS" metric="cls" value={performanceSummary.worstCls} display={formatLayoutShift(performanceSummary.worstCls)} />
          <CountTile label="Slow requests" value={performanceSummary.slowRequestCount} />
          <CountTile label="Oversized assets" value={performanceSummary.oversizedAssetCount} />
          <CountTile label="Failed subresources" value={performanceSummary.failedSubresourceCount} />
        </dl>
      )}
    </section>
  );
}
