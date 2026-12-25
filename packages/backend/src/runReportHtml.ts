import { formatVideoOffset, TEST_PILLAR_LABELS, type PerformanceSummary } from "@silly-rabbit/shared";
import { linkOrText, markup, trustedMarkup, type SafeMarkup } from "./htmlMarkup.js";
import { REPORT_SEVERITIES, type ReportRunMetadata, type ReportStep, type RunReport } from "./runReportData.js";
import { activeFindingsBySeverity, badge, findingsSection } from "./runReportHtmlFindings.js";
import { REPORT_STYLES } from "./runReportHtmlStyles.js";
import { formatDuration, formatMetric, formatTimestamp } from "./runReportText.js";

export const REPORT_CONTENT_SECURITY_POLICY = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

const COST_DECIMALS = 4;

function formatCost(costUsd: number): string {
  return `$${costUsd.toFixed(COST_DECIMALS)}`;
}

function fact(label: string, value: string | number | SafeMarkup): SafeMarkup {
  return markup`<div><dt>${label}</dt><dd>${value}</dd></div>`;
}

function describeJudgeEvidence(evidence: ReportRunMetadata["judgeEvidence"]): string {
  if (!evidence) {
    return "not recorded";
  }
  return evidence.model ? `${evidence.mode} (${evidence.model})` : evidence.mode;
}

function statusBadge(run: ReportRunMetadata): SafeMarkup {
  return run.unverifiedGoalReason ? badge(`Goal not verified · ${run.unverifiedGoalReason}`, "warning") : badge(run.status);
}

function headerSection(report: RunReport): SafeMarkup {
  const { run } = report;
  return markup`<header>
<h1>Silly Rabbit audit report</h1>
<p class="badges">${statusBadge(run)}</p>
<dl class="card facts">
${fact("Target", linkOrText(run.targetUrl))}
${fact("Run ID", run.id)}
${fact("Mode", run.mode)}
${fact("Pillars", run.pillars ? run.pillars.map((pillar) => TEST_PILLAR_LABELS[pillar]).join(", ") : "not recorded")}
${fact("Started", formatTimestamp(run.startedAt))}
${fact("Finished", run.finishedAt ? formatTimestamp(run.finishedAt) : "in progress")}
${fact("Duration", run.durationSeconds === undefined ? "in progress" : formatDuration(run.durationSeconds))}
${fact("Cost", formatCost(run.costUsd))}
${fact("Steps", run.stepsUsed)}
${fact("LLM calls", run.llmCallsUsed)}
${fact("Judge evidence", describeJudgeEvidence(run.judgeEvidence))}
${run.authProfile !== undefined && fact("Auth profile", run.authProfile)}
</dl>
<h2>Charter</h2>
<p class="card description">${run.charter}</p>
${run.error !== undefined && markup`<h2>Run error</h2><p class="card description">${run.error}</p>`}
</header>`;
}

function tiles(entries: readonly (readonly [string, string | number])[]): SafeMarkup {
  return markup`<dl class="tiles">${entries.map(([label, value]) => fact(label, value))}</dl>`;
}

function summarySection(report: RunReport): SafeMarkup {
  const { findings } = report;
  const active = activeFindingsBySeverity(report);
  const verdicts = [...new Set(active.map((finding) => finding.verdict).filter((verdict) => verdict !== undefined))];
  const severityEntries = REPORT_SEVERITIES.map((severity) => [severity, active.filter((finding) => finding.severity === severity).length] as const);
  const verdictEntries = verdicts.map(
    (verdict) => [verdict.replaceAll("_", " "), active.filter((finding) => finding.verdict === verdict).length] as const,
  );
  return markup`<section>
<h2>Summary</h2>
${tiles(severityEntries)}
${tiles([
  ["Active", findings.activeCount],
  ["New", findings.newCount],
  ["Recurring", findings.recurringCount],
  ["Resolved", findings.resolvedCount],
  ["Dismissed", findings.dismissedCount],
])}
${verdicts.length > 0 && tiles(verdictEntries)}
</section>`;
}

function performanceSection(summary: PerformanceSummary | undefined): SafeMarkup {
  if (!summary) {
    return markup`<section><h2>Performance summary</h2><p class="empty">No performance measurements were recorded for this run.</p></section>`;
  }
  return markup`<section>
<h2>Performance summary</h2>
${tiles([
  ["Pages measured", summary.pagesMeasured],
  ["Worst TTFB", formatMetric(summary.worstTtfbMs, " ms")],
  ["Worst FCP", formatMetric(summary.worstFcpMs, " ms")],
  ["Worst LCP", formatMetric(summary.worstLcpMs, " ms")],
  ["Worst CLS", formatMetric(summary.worstCls, "")],
  ["Slow requests", summary.slowRequestCount],
  ["Oversized assets", summary.oversizedAssetCount],
  ["Failed subresources", summary.failedSubresourceCount],
])}
</section>`;
}

function modelRow(entry: ReportRunMetadata["models"][number]): SafeMarkup {
  const cells = [entry.model, entry.providerId, entry.calls, entry.inputTokens, entry.outputTokens, formatCost(entry.costUsd)];
  return markup`<tr>${cells.map((cell) => markup`<td>${cell}</td>`)}</tr>`;
}

function modelsSection(run: ReportRunMetadata): SafeMarkup | false {
  return (
    run.models.length > 0 &&
    markup`<section><h2>Models</h2><div class="table-scroll" tabindex="0" role="region" aria-label="Model usage"><table>
<thead><tr><th>Model</th><th>Provider</th><th>Calls</th><th>Input tokens</th><th>Output tokens</th><th>Cost</th></tr></thead>
<tbody>${run.models.map(modelRow)}</tbody>
</table></div></section>`
  );
}

function timelineStep(step: ReportStep): SafeMarkup {
  return markup`<li>
<span class="step-number">${step.number}</span>
<div class="step-body">
<strong>${step.title ?? step.url}</strong><br />
<span class="muted">${linkOrText(step.url)} · ${formatTimestamp(step.observedAt)}</span><br />
<span class="muted">Console errors: ${step.consoleErrorCount} · HTTP errors: ${step.httpErrorCount}</span>
${step.blockedActions.map((blocked) => markup`<br /><span class="muted">Blocked ${blocked}</span>`)}
</div>
${step.videoOffsetMs !== undefined && markup`<span class="step-offset">Video ${formatVideoOffset(step.videoOffsetMs)}</span>`}
</li>`;
}

function timelineSection(steps: readonly ReportStep[]): SafeMarkup {
  return markup`<section>
<h2>Step timeline</h2>
${
  steps.length === 0
    ? markup`<p class="empty">No steps were recorded for this run.</p>`
    : markup`<ol class="timeline">${steps.map(timelineStep)}</ol>`
}
</section>`;
}

export function renderRunReportHtml(report: RunReport): string {
  const document = markup`<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${REPORT_CONTENT_SECURITY_POLICY}" />
<meta name="referrer" content="no-referrer" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Silly Rabbit audit report ${report.run.id}</title>
<style>${trustedMarkup(REPORT_STYLES)}</style>
</head>
<body>
<main>
${headerSection(report)}
${summarySection(report)}
${performanceSection(report.performanceSummary)}
${findingsSection(report)}
${timelineSection(report.steps)}
${modelsSection(report.run)}
<p class="muted">Generated ${formatTimestamp(report.generatedAt)}</p>
</main>
</body>
</html>`;
  return `<!doctype html>\n${document.markup}\n`;
}
