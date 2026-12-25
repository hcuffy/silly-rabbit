import { linkOrText, markup, type SafeMarkup } from "./htmlMarkup.js";
import { REPORT_SEVERITIES, type ReportFinding, type RunReport } from "./runReportData.js";
import { CATEGORY_HEADINGS } from "./runReportText.js";

const PERCENT = 100;

export function badge(label: string, tone: string = label): SafeMarkup {
  return markup`<span class="badge badge--${tone.toLowerCase()}">${label}</span>`;
}

export function activeFindingsBySeverity(report: RunReport): ReportFinding[] {
  return report.findings.active
    .flatMap((group) => group.findings)
    .toSorted((left, right) => REPORT_SEVERITIES.indexOf(left.severity) - REPORT_SEVERITIES.indexOf(right.severity));
}

function evidenceList(heading: string, items: readonly SafeMarkup[]): SafeMarkup | false {
  return items.length > 0 && markup`<h4>${heading}</h4><ul class="evidence">${items.map((item) => markup`<li>${item}</li>`)}</ul>`;
}

function metadataRow(label: string, value: string | SafeMarkup): SafeMarkup {
  return markup`<div><dt>${label}</dt><dd>${value}</dd></div>`;
}

function findingDetails(finding: ReportFinding): SafeMarkup {
  return markup`<details>
<summary>Evidence and metadata</summary>
${evidenceList(
  "Console messages",
  finding.consoleMessages.map((message) => markup`<code>${message}</code>`),
)}
${evidenceList(
  "Network errors",
  finding.networkErrors.map(
    (networkError) => markup`<code>${networkError.method ?? "GET"} ${linkOrText(networkError.url)} → ${networkError.status}</code>`,
  ),
)}
<dl class="facts">
${metadataRow("Screen", linkOrText(finding.screenId))}
${metadataRow("Type", finding.type)}
${finding.rule !== undefined && metadataRow("Rule", finding.rule)}
${finding.origin !== undefined && metadataRow("Origin", linkOrText(finding.origin))}
${finding.confidence !== undefined && metadataRow("Confidence", `${Math.round(finding.confidence * PERCENT)}%`)}
${metadataRow("Finding ID", finding.id)}
</dl>
</details>`;
}

function findingCard(finding: ReportFinding): SafeMarkup {
  return markup`<article class="card finding finding--${finding.severity.toLowerCase()}">
<p class="badges">${badge(finding.severity)} ${badge(CATEGORY_HEADINGS[finding.category], "pillar")} ${badge(finding.status)}
${finding.verdict !== undefined && badge(finding.verdict.replaceAll("_", " "), "verdict")}</p>
<h3>${finding.summary}</h3>
${finding.description !== undefined && markup`<p class="description">${finding.description}</p>`}
${findingDetails(finding)}
</article>`;
}

export function findingsSection(report: RunReport): SafeMarkup {
  const findings = activeFindingsBySeverity(report);
  return markup`<section>
<h2>Findings</h2>
${findings.length === 0 ? markup`<p class="empty">No active findings.</p>` : findings.map(findingCard)}
</section>`;
}
