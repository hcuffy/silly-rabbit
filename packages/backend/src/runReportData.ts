import { redactSensitiveQueryValues } from "@silly-rabbit/engine";
import {
  describeUnverifiedGoal,
  redactUrlCredentials,
  type Finding,
  type JudgeEvidence,
  type LlmUsageEntry,
  type PerformanceSummary,
  type Run,
  type RunStep,
  type TestPillar,
} from "@silly-rabbit/shared";
import dayjs from "dayjs";
import type { ReportCheck } from "./runReportJunit.js";

export const REPORT_CATEGORIES = ["SECURITY", "PERFORMANCE", "UI_UX", "FUNCTIONAL"] as const;
export const REPORT_SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "WARNING", "UNRATED"] as const;

export type ReportCategory = (typeof REPORT_CATEGORIES)[number];
export type ReportSeverity = (typeof REPORT_SEVERITIES)[number];

const MAX_EVIDENCE_ITEMS = 10;
const MAX_TEXT_LENGTH = 2000;
const URL_IN_TEXT_PATTERN = /\b(?:https?|wss?|ftp):\/\/[^\s"'<>`]+/gi;
const URL_USERINFO_PATTERN = /\b((?:https?|wss?|ftp):\/\/)[^\s/@?#]*@/gi;
const OAUTH_PARAMETER_NAMES: ReadonlySet<string> = new Set(["code", "state"]);
const BIDI_CONTROL_PATTERN = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;
const ALLOWED_CONTROL_CODES: ReadonlySet<number> = new Set([9, 10, 13]);
const DELETE_CODE = 127;
const FIRST_PRINTABLE_CODE = 32;
const AUTHORIZATION_HEADER_PATTERN = /\b(proxy-authorization|authorization)(["']?\s*[:=]\s*["']?)(?:(?:bearer|basic|token)\s+)?[^\s"',;]+/gi;
const COOKIE_HEADER_PATTERN = /\b(set-cookie|cookie)(["']?\s*:\s*["']?)(?=[^\s=;"']+=)[^\r\n"']*/gi;
const BEARER_TOKEN_PATTERN = /\bbearer\s+(?=[\w~+/=.-]*[\d._~+/=-])[\w~+/=.-]{8,}/gi;
const JWT_PATTERN = /\beyJ[\w-]*\.[\w-]+\.[\w-]*/g;
const REDACTED = "[redacted]";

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
  description?: string;
  verdict?: Finding["verdict"];
  humanVerdict?: Finding["humanVerdict"];
  confidence?: number;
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
  unverifiedGoalReason?: string;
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

export interface ReportStep {
  number: number;
  url: string;
  title?: string;
  observedAt: string;
  consoleErrorCount: number;
  httpErrorCount: number;
  videoOffsetMs?: number;
  blockedActions: string[];
}

export interface RunReport {
  schemaVersion: 1;
  generatedAt: string;
  run: ReportRunMetadata;
  performanceSummary?: PerformanceSummary;
  steps: ReportStep[];
  checks?: ReportCheck[];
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
  return text.replace(URL_IN_TEXT_PATTERN, (candidate) => redactSensitiveQueryValues(candidate, OAUTH_PARAMETER_NAMES));
}

export function redactCredentialsInText(text: string): string {
  return text
    .replace(AUTHORIZATION_HEADER_PATTERN, `$1$2${REDACTED}`)
    .replace(COOKIE_HEADER_PATTERN, `$1$2${REDACTED}`)
    .replace(BEARER_TOKEN_PATTERN, `Bearer ${REDACTED}`)
    .replace(JWT_PATTERN, "[redacted-jwt]");
}

function isAllowedCharacter(character: string): boolean {
  if (BIDI_CONTROL_PATTERN.test(character)) {
    return false;
  }
  const code = character.codePointAt(0) ?? FIRST_PRINTABLE_CODE;
  return ALLOWED_CONTROL_CODES.has(code) || (code >= FIRST_PRINTABLE_CODE && code !== DELETE_CODE);
}

export function stripControlCharacters(text: string): string {
  return [...text].filter(isAllowedCharacter).join("");
}

export function sanitizeReportText(text: string): string {
  const withoutUserinfo = redactUrlCredentials(text);
  const bounded = withoutUserinfo.length > MAX_TEXT_LENGTH ? `${withoutUserinfo.slice(0, MAX_TEXT_LENGTH)}…` : withoutUserinfo;
  const withoutControlCharacters = stripControlCharacters(bounded);
  return redactCredentialsInText(redactUrlsInText(withoutControlCharacters.replace(URL_USERINFO_PATTERN, "$1")));
}

export function categoryOfFinding(type: Finding["type"]): ReportCategory {
  if (type === "SECURITY" || type === "PERFORMANCE") {
    return type;
  }
  const isUiType = type === "VISUAL" || type === "BLANK_SCREEN" || type === "STATE_DIVERGENCE" || type === "ACCESSIBILITY";
  return isUiType ? "UI_UX" : "FUNCTIONAL";
}

function summaryOf(finding: Finding): string {
  return sanitizeReportText(finding.audit?.summary ?? finding.explanation ?? finding.reasoning ?? finding.type);
}

function descriptionOf(finding: Finding): string | undefined {
  const summary = summaryOf(finding);
  const details = [finding.explanation, finding.reasoning]
    .filter((text): text is string => Boolean(text))
    .map(sanitizeReportText)
    .filter((text) => text !== summary);
  return details.length > 0 ? [...new Set(details)].join("\n\n") : undefined;
}

function toReportFinding(finding: Finding): ReportFinding {
  const description = descriptionOf(finding);
  return {
    id: finding.id,
    category: categoryOfFinding(finding.type),
    type: finding.type,
    severity: finding.severity ?? "UNRATED",
    status: finding.status,
    ...(finding.audit ? { rule: sanitizeReportText(finding.audit.rule), origin: sanitizeReportText(finding.audit.origin) } : {}),
    summary: summaryOf(finding),
    ...(description ? { description } : {}),
    ...(finding.verdict ? { verdict: finding.verdict } : {}),
    ...(finding.humanVerdict ? { humanVerdict: finding.humanVerdict } : {}),
    ...(finding.confidence === undefined ? {} : { confidence: finding.confidence }),
    screenId: sanitizeReportText(finding.screenId),
    consoleMessages: (finding.evidence.consoleMessages ?? []).slice(0, MAX_EVIDENCE_ITEMS).map(sanitizeReportText),
    networkErrors: (finding.evidence.networkErrors ?? []).slice(0, MAX_EVIDENCE_ITEMS).map((networkError) => ({
      ...(networkError.method ? { method: sanitizeReportText(networkError.method) } : {}),
      url: sanitizeReportText(networkError.url),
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

function sanitizeJudgeEvidence(evidence: JudgeEvidence): JudgeEvidence {
  return { ...evidence, ...(evidence.model ? { model: sanitizeReportText(evidence.model) } : {}) };
}

function buildRunMetadata(run: Run): ReportRunMetadata {
  const started = dayjs(run.startedAt);
  const unverifiedGoalReason = describeUnverifiedGoal(run);
  return {
    id: run.id,
    mode: run.mode,
    status: run.status,
    ...(unverifiedGoalReason ? { unverifiedGoalReason } : {}),
    targetUrl: sanitizeReportText(run.targetBaseUrl),
    charter: sanitizeReportText(run.charter),
    ...(run.pillars ? { pillars: run.pillars } : {}),
    ...(run.authProfile ? { authProfile: run.authProfile } : {}),
    startedAt: started.toISOString(),
    ...(run.finishedAt ? { finishedAt: dayjs(run.finishedAt).toISOString(), durationSeconds: dayjs(run.finishedAt).diff(started, "second") } : {}),
    stepsUsed: run.stepsUsed,
    llmCallsUsed: run.llmCallsUsed,
    costUsd: run.costUsd,
    ...(run.routing ? { routing: run.routing } : {}),
    models: (run.llmUsage?.entries ?? []).map((entry) => ({ ...entry, model: sanitizeReportText(entry.model) })),
    ...(run.judgeEvidence ? { judgeEvidence: sanitizeJudgeEvidence(run.judgeEvidence) } : {}),
    ...(run.error ? { error: sanitizeReportText(run.error) } : {}),
  };
}

function toReportStep(step: RunStep): ReportStep {
  return {
    number: step.index + 1,
    url: sanitizeReportText(step.url),
    ...(step.title ? { title: sanitizeReportText(step.title) } : {}),
    observedAt: dayjs(step.observedAt).toISOString(),
    consoleErrorCount: step.consoleErrorCount,
    httpErrorCount: step.httpErrorCount,
    ...(step.videoOffsetMs === undefined ? {} : { videoOffsetMs: step.videoOffsetMs }),
    blockedActions: (step.blockedActions ?? []).map((blocked) => sanitizeReportText(`${blocked.description}: ${blocked.reason}`)),
  };
}

export function buildRunReport(run: Run, findings: readonly Finding[], generatedAt: Date): RunReport {
  const activeFindings = findings.filter((finding) => finding.status === "NEW" || finding.status === "RECURRING");
  return {
    schemaVersion: 1,
    generatedAt: dayjs(generatedAt).toISOString(),
    run: buildRunMetadata(run),
    ...(run.performanceSummary ? { performanceSummary: run.performanceSummary } : {}),
    steps: (run.steps ?? []).map(toReportStep),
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
