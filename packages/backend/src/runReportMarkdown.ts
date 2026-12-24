import type { PerformanceSummary } from "@silly-rabbit/shared";
import { TEST_PILLAR_LABELS } from "@silly-rabbit/shared";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import type { ReportCategory, ReportFinding, ReportRunMetadata, RunReport } from "./runReportData.js";

dayjs.extend(utc);

const CATEGORY_HEADINGS: Record<ReportCategory, string> = {
  SECURITY: "Security",
  PERFORMANCE: "Performance",
  UI_UX: "UI/UX",
  FUNCTIONAL: "Functional",
};

const TIMESTAMP_FORMAT = "YYYY-MM-DD HH:mm:ss [UTC]";
const SECONDS_PER_MINUTE = 60;

const MARKDOWN_SPECIAL_CHARACTERS = /[\\`*_[\]()!#|<>~&]/g;

function escapeText(text: string): string {
  return text.replaceAll(/\s+/g, " ").replaceAll(MARKDOWN_SPECIAL_CHARACTERS, (character) => `\\${character}`);
}

function inlineCode(text: string): string {
  const flattened = text.replaceAll(/\s+/g, " ").trim();
  const longestRun = Math.max(0, ...[...flattened.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = "`".repeat(longestRun + 1);
  const padding = flattened.startsWith("`") || flattened.endsWith("`") ? " " : "";
  return `${fence}${padding}${flattened}${padding}${fence}`;
}

function tableCode(text: string): string {
  return inlineCode(text.replaceAll("|", "\\|"));
}

function formatTimestamp(iso: string): string {
  return dayjs(iso).utc().format(TIMESTAMP_FORMAT);
}

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const seconds = totalSeconds % SECONDS_PER_MINUTE;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

function table(headers: readonly string[], rows: readonly (readonly string[])[]): string[] {
  return [`| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((row) => `| ${row.join(" | ")} |`)];
}

function runSection(run: ReportRunMetadata): string[] {
  const rows: string[][] = [
    ["Run", tableCode(run.id)],
    ["Target", tableCode(run.targetUrl)],
    ["Mode", run.mode],
    ["Status", run.status],
    ["Pillars", run.pillars ? run.pillars.map((pillar) => TEST_PILLAR_LABELS[pillar]).join(", ") : "not recorded"],
    ["Started", formatTimestamp(run.startedAt)],
    ["Finished", run.finishedAt ? formatTimestamp(run.finishedAt) : "in progress"],
    ["Duration", run.durationSeconds === undefined ? "in progress" : formatDuration(run.durationSeconds)],
    ["Steps", String(run.stepsUsed)],
    ["LLM calls", String(run.llmCallsUsed)],
    ["Cost", `$${run.costUsd.toFixed(4)}`],
    [
      "Judge evidence",
      run.judgeEvidence ? `${run.judgeEvidence.mode}${run.judgeEvidence.model ? ` (${escapeText(run.judgeEvidence.model)})` : ""}` : "not recorded",
    ],
  ];
  if (run.authProfile) {
    rows.push(["Auth profile", tableCode(run.authProfile)]);
  }
  if (run.error) {
    rows.push(["Error", escapeText(run.error)]);
  }
  return ["## Run", "", ...table(["Field", "Value"], rows)];
}

function modelsSection(run: ReportRunMetadata): string[] {
  if (run.models.length === 0) {
    return [];
  }
  const rows = run.models.map((entry) => [
    tableCode(entry.model),
    entry.providerId,
    String(entry.calls),
    String(entry.inputTokens),
    String(entry.outputTokens),
    `$${entry.costUsd.toFixed(4)}`,
  ]);
  return ["", "### Models", "", ...table(["Model", "Provider", "Calls", "Input tokens", "Output tokens", "Cost"], rows)];
}

function formatMetric(value: number | undefined, unit: string): string {
  return value === undefined ? "n/a" : `${Number.isInteger(value) ? value : value.toFixed(3)}${unit}`;
}

function performanceSection(summary: PerformanceSummary | undefined): string[] {
  if (!summary) {
    return ["## Performance summary", "", "No performance measurements were recorded for this run."];
  }
  const rows: string[][] = [
    ["Pages measured", String(summary.pagesMeasured)],
    ["Worst TTFB", formatMetric(summary.worstTtfbMs, " ms")],
    ["Worst FCP", formatMetric(summary.worstFcpMs, " ms")],
    ["Worst LCP", formatMetric(summary.worstLcpMs, " ms")],
    ["Worst CLS", formatMetric(summary.worstCls, "")],
    ["Slow requests", String(summary.slowRequestCount)],
    ["Oversized assets", String(summary.oversizedAssetCount)],
    ["Failed subresources", String(summary.failedSubresourceCount)],
  ];
  return ["## Performance summary", "", ...table(["Metric", "Value"], rows)];
}

function findingBlock(finding: ReportFinding): string[] {
  const badges = [finding.severity, finding.status, ...(finding.rule ? [finding.rule] : [])].map((badge) => inlineCode(badge)).join(" ");
  const lines = ["", `#### ${badges} ${escapeText(finding.summary)}`, ""];
  lines.push(`- Screen: ${inlineCode(finding.screenId)}`);
  if (finding.origin) {
    lines.push(`- Origin: ${inlineCode(finding.origin)}`);
  }
  for (const message of finding.consoleMessages) {
    lines.push(`- Console: ${inlineCode(message)}`);
  }
  for (const networkError of finding.networkErrors) {
    lines.push(`- Network: ${inlineCode(`${networkError.method ?? "GET"} ${networkError.url} → ${networkError.status}`)}`);
  }
  return lines;
}

function findingsSection(report: RunReport): string[] {
  const { findings } = report;
  const lines = [
    "## Findings",
    "",
    `${findings.activeCount} active (${findings.newCount} new, ${findings.recurringCount} recurring) · ` +
      `${findings.resolvedCount} resolved · ${findings.dismissedCount} dismissed`,
  ];
  if (findings.active.length === 0) {
    return [...lines, "", "No active findings."];
  }
  for (const group of findings.active) {
    lines.push("", `### ${CATEGORY_HEADINGS[group.category]} (${group.findings.length})`);
    for (const finding of group.findings) {
      lines.push(...findingBlock(finding));
    }
  }
  return lines;
}

export function renderRunReportMarkdown(report: RunReport): string {
  const sections = [
    ["# Silly Rabbit audit report", "", `Generated ${formatTimestamp(report.generatedAt)}`],
    [...runSection(report.run), ...modelsSection(report.run)],
    performanceSection(report.performanceSummary),
    findingsSection(report),
  ];
  return `${sections.map((section) => section.join("\n")).join("\n\n")}\n`;
}
