import { redactSensitiveQueryValues } from "@silly-rabbit/engine";
import type { Finding, JudgeEvidence, LlmUsageEntry, PerformanceSummary, Run, TestPillar } from "@silly-rabbit/shared";
import dayjs from "dayjs";

export const REPORT_CATEGORIES = ["SECURITY", "PERFORMANCE", "UI_UX", "FUNCTIONAL"] as const;
export const REPORT_SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "WARNING", "UNRATED"] as const;

export type ReportCategory = (typeof REPORT_CATEGORIES)[number];
export type ReportSeverity = (typeof REPORT_SEVERITIES)[number];

const MAX_EVIDENCE_ITEMS = 10;
const URL_IN_TEXT_PATTERN = /https?:\/\/[^\s"'<>`]+/gi;

export interface ReportNetworkError {
  method?: string;
  url: string;
  status: number;
}

export interface ReportFinding {
  id: string;
  category: ReportCategory;
  type: Finding["type"];
  severity: ReportSeverity;
  status: Finding["status"];
  rule?: string;
  origin?: string;
  summary: string;
  screenId: string;
  consoleMessages: string[];
  networkErrors: ReportNetworkError[];
}

export interface ReportFindingGroup {
  category: ReportCategory;
  findings: ReportFinding[];
}

export interface ReportRunMetadata {
  id: string;
  mode: Run["mode"];
  status: Run["status"];
  targetUrl: string;
  charter: string;
  pillars?: TestPillar[];
  authProfile?: string;
  startedAt: string;
  finishedAt?: string;
  durationSeconds?: number;
  stepsUsed: number;
  llmCallsUsed: number;
  costUsd: number;
  routing?: Run["routing"];
  models: LlmUsageEntry[];
  judgeEvidence?: JudgeEvidence;
  error?: string;
}

export interface RunReport {
  schemaVersion: 1;
  generatedAt: string;
  run: ReportRunMetadata;
  performanceSummary?: PerformanceSummary;
  findings: {
    activeCount: number;
    newCount: number;
    recurringCount: number;
    resolvedCount: number;
    dismissedCount: number;
    active: ReportFindingGroup[];
  };
}

export function redactUrlsInText(text: string): string {
  return text.replace(URL_IN_TEXT_PATTERN, (candidate) => redactSensitiveQueryValues(candidate));
}

export function categoryOfFinding(type: Finding["type"]): ReportCategory {
  if (type === "SECURITY" || type === "PERFORMANCE") {
    return type;
  }
  return type === "VISUAL" || type === "BLANK_SCREEN" || type === "STATE_DIVERGENCE" ? "UI_UX" : "FUNCTIONAL";
}

function summaryOf(finding: Finding): string {
  return redactUrlsInText(finding.audit?.summary ?? finding.explanation ?? finding.reasoning ?? finding.type);
}

function toReportFinding(finding: Finding): ReportFinding {
  return {
    id: finding.id,
    category: categoryOfFinding(finding.type),
    type: finding.type,
    severity: finding.severity ?? "UNRATED",
    status: finding.status,
    ...(finding.audit ? { rule: finding.audit.rule, origin: redactSensitiveQueryValues(finding.audit.origin) } : {}),
    summary: summaryOf(finding),
    screenId: redactUrlsInText(finding.screenId),
    consoleMessages: (finding.evidence.consoleMessages ?? []).slice(0, MAX_EVIDENCE_ITEMS).map(redactUrlsInText),
    networkErrors: (finding.evidence.networkErrors ?? []).slice(0, MAX_EVIDENCE_ITEMS).map((networkError) => ({
      ...(networkError.method ? { method: networkError.method } : {}),
      url: redactSensitiveQueryValues(networkError.url),
      status: networkError.status,
    })),
  };
}

function groupActiveFindings(findings: readonly ReportFinding[]): ReportFindingGroup[] {
  return REPORT_CATEGORIES.map((category) => ({
    category,
    findings: findings
      .filter((finding) => finding.category === category)
      .toSorted((left, right) => REPORT_SEVERITIES.indexOf(left.severity) - REPORT_SEVERITIES.indexOf(right.severity)),
  })).filter((group) => group.findings.length > 0);
}

function countByStatus(findings: readonly Finding[], status: Finding["status"]): number {
  return findings.filter((finding) => finding.status === status).length;
}

function buildRunMetadata(run: Run): ReportRunMetadata {
  const started = dayjs(run.startedAt);
  return {
    id: run.id,
    mode: run.mode,
    status: run.status,
    targetUrl: redactSensitiveQueryValues(run.targetBaseUrl),
    charter: redactUrlsInText(run.charter),
    ...(run.pillars ? { pillars: run.pillars } : {}),
    ...(run.authProfile ? { authProfile: run.authProfile } : {}),
    startedAt: started.toISOString(),
    ...(run.finishedAt ? { finishedAt: dayjs(run.finishedAt).toISOString(), durationSeconds: dayjs(run.finishedAt).diff(started, "second") } : {}),
    stepsUsed: run.stepsUsed,
    llmCallsUsed: run.llmCallsUsed,
    costUsd: run.costUsd,
    ...(run.routing ? { routing: run.routing } : {}),
    models: run.llmUsage?.entries ?? [],
    ...(run.judgeEvidence ? { judgeEvidence: run.judgeEvidence } : {}),
    ...(run.error ? { error: redactUrlsInText(run.error) } : {}),
  };
}

export function buildRunReport(run: Run, findings: readonly Finding[], generatedAt: Date): RunReport {
  const activeFindings = findings.filter((finding) => finding.status === "NEW" || finding.status === "RECURRING");
  return {
    schemaVersion: 1,
    generatedAt: dayjs(generatedAt).toISOString(),
    run: buildRunMetadata(run),
    ...(run.performanceSummary ? { performanceSummary: run.performanceSummary } : {}),
    findings: {
      activeCount: activeFindings.length,
      newCount: countByStatus(findings, "NEW"),
      recurringCount: countByStatus(findings, "RECURRING"),
      resolvedCount: countByStatus(findings, "RESOLVED"),
      dismissedCount: countByStatus(findings, "DISMISSED"),
      active: groupActiveFindings(activeFindings.map(toReportFinding)),
    },
  };
}
