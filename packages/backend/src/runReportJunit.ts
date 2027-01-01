import type { TestRun } from "@silly-rabbit/shared";
import { sanitizeReportText, type ReportFinding, type RunReport } from "./runReportData.js";

export interface ReportCheck {
  kind: "happy" | "boundary";
  description: string;
  expectedOutcome: string;
  result: TestRun["checkOutcomes"][number]["result"];
  unverified?: boolean;
}

interface JunitCase {
  classname: string;
  name: string;
  outcome: "passed" | "failure" | "error" | "skipped";
  message?: string;
  type?: string;
  detail?: string;
}

interface JunitSuite {
  name: string;
  cases: JunitCase[];
}

const INVALID_XML_CHARACTERS = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;
const XML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
  "\t": "&#9;",
  "\n": "&#10;",
  "\r": "&#13;",
};

function escapeXml(text: string): string {
  return text.replaceAll(INVALID_XML_CHARACTERS, "").replaceAll(/[&<>"'\t\n\r]/g, (character) => XML_ENTITIES[character] ?? character);
}

function attributes(values: Record<string, string | number>): string {
  return Object.entries(values)
    .map(([name, value]) => ` ${name}="${escapeXml(String(value))}"`)
    .join("");
}

export function buildReportChecks(testRun: TestRun): ReportCheck[] {
  return testRun.checkOutcomes.map((outcome) => {
    const hypothesis = testRun.testPlan.find((candidate) => candidate.id === outcome.hypothesisId);
    const check = outcome.check === "happy" ? hypothesis?.happyPathCheck : hypothesis?.boundaryCheck;
    return {
      kind: outcome.check,
      description: sanitizeReportText(check?.description ?? outcome.hypothesisId),
      expectedOutcome: sanitizeReportText(check?.expectedOutcome ?? ""),
      result: outcome.result,
      ...(outcome.unverified ? { unverified: true } : {}),
    };
  });
}

function aiLabel(judgedByAi: boolean, name: string): string {
  return judgedByAi ? `[AI] ${name}` : name;
}

function checkCase(check: ReportCheck): JunitCase {
  const base = { classname: `silly-rabbit.checks.${check.kind}` };
  if (check.unverified && check.result === "failed") {
    return { ...base, name: aiLabel(true, check.description), outcome: "failure", type: "unverified", message: "not verified, needs a human" };
  }
  if (check.result === "passed") {
    return { ...base, name: aiLabel(true, check.description), outcome: "passed" };
  }
  if (check.result === "failed") {
    const message = `expected: ${check.expectedOutcome}`;
    return { ...base, name: aiLabel(true, check.description), outcome: "failure", type: "check-failed", message };
  }
  const message = check.result === "timed_out" ? "not verified: the check timed out" : "not verified: the check was skipped";
  return { ...base, name: check.description, outcome: "skipped", message };
}

function findingDetail(finding: ReportFinding): string {
  return [
    finding.description,
    `screen: ${finding.screenId}`,
    ...finding.consoleMessages.map((message) => `console: ${message}`),
    ...finding.networkErrors.map((error) => `network: ${error.method ?? "GET"} ${error.url} -> ${error.status}`),
  ]
    .filter(Boolean)
    .join("\n");
}

function findingOutcome(finding: ReportFinding): JunitCase["outcome"] {
  if (finding.humanVerdict === "confirmed_issue") {
    return "failure";
  }
  if (finding.humanVerdict === "intended_behavior" || finding.verdict === "INTENDED_CHANGE") {
    return "passed";
  }
  return "failure";
}

function findingMessage(finding: ReportFinding): string {
  const needsHuman = finding.verdict === "NEEDS_HUMAN" && finding.humanVerdict !== "confirmed_issue";
  return needsHuman ? `not verified, needs a human: ${finding.summary}` : finding.summary;
}

function findingCase(finding: ReportFinding): JunitCase {
  const judgedByAi = (finding.confidence ?? 0) > 0;
  const outcome = findingOutcome(finding);
  return {
    classname: `silly-rabbit.findings.${finding.category.toLowerCase()}`,
    name: `${aiLabel(judgedByAi, finding.summary)} (${finding.id})`,
    outcome,
    ...(outcome === "passed" ? {} : { type: finding.type, detail: findingDetail(finding), message: findingMessage(finding) }),
  };
}

function runCase({ run }: RunReport): JunitCase {
  const base = { classname: "silly-rabbit.run", name: "run completed" };
  if (run.status === "FAILED") {
    return { ...base, outcome: "error", type: "run-failed", message: run.error ?? "the run failed" };
  }
  if (run.status !== "COMPLETED") {
    return { ...base, outcome: "skipped", message: `not verified: the run is ${run.status}` };
  }
  if (run.unverifiedGoalReason) {
    return {
      ...base,
      name: aiLabel(true, "agent goal verified"),
      outcome: "failure",
      type: "unverified",
      message: `not verified: ${run.unverifiedGoalReason}`,
    };
  }
  return { ...base, outcome: "passed" };
}

function renderCase(testCase: JunitCase): string {
  const open = `    <testcase${attributes({ classname: testCase.classname, name: testCase.name })}`;
  if (testCase.outcome === "passed") {
    return `${open}/>`;
  }
  const details = attributes({
    ...(testCase.type && testCase.outcome !== "skipped" ? { type: testCase.type } : {}),
    message: testCase.message ?? "",
  });
  const body = testCase.outcome === "skipped" || !testCase.detail ? "" : escapeXml(testCase.detail);
  return `${open}>\n      <${testCase.outcome}${details}>${body}</${testCase.outcome}>\n    </testcase>`;
}

function totals(cases: readonly JunitCase[]): Record<string, number> {
  const count = (outcome: JunitCase["outcome"]) => cases.filter((testCase) => testCase.outcome === outcome).length;
  return { tests: cases.length, failures: count("failure"), errors: count("error"), skipped: count("skipped") };
}

function renderSuite(suite: JunitSuite, timestamp: string): string {
  const open = `  <testsuite${attributes({ name: suite.name, ...totals(suite.cases), timestamp })}>`;
  return [open, ...suite.cases.map(renderCase), "  </testsuite>"].join("\n");
}

export function renderRunReportJunit(report: RunReport): string {
  const suites: JunitSuite[] = [
    { name: "run", cases: [runCase(report)] },
    { name: "checks", cases: (report.checks ?? []).map(checkCase) },
    { name: "findings", cases: report.findings.active.flatMap((group) => group.findings).map(findingCase) },
  ].filter((suite) => suite.cases.length > 0);
  const root = attributes({
    name: `silly-rabbit run ${report.run.id} ${report.run.targetUrl}`,
    ...totals(suites.flatMap((suite) => suite.cases)),
    time: report.run.durationSeconds ?? 0,
  });
  const body = suites.map((suite) => renderSuite(suite, report.run.startedAt));
  return [`<?xml version="1.0" encoding="UTF-8"?>`, `<testsuites${root}>`, ...body, "</testsuites>", ""].join("\n");
}
