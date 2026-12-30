import dayjs from "dayjs";
import type { FindingRepo } from "./repos/findingRepo.js";
import type { RunRepo } from "./repos/runRepo.js";
import type { TestRunRepo } from "./repos/testRunRepo.js";
import { buildRunReport, type RunReport } from "./runReportData.js";
import { REPORT_CONTENT_SECURITY_POLICY, renderRunReportHtml } from "./runReportHtml.js";
import { buildReportChecks, renderRunReportJunit } from "./runReportJunit.js";
import { renderRunReportMarkdown } from "./runReportMarkdown.js";

export const REPORT_FORMATS = ["markdown", "json", "html", "junit"] as const;

export type ReportFormat = (typeof REPORT_FORMATS)[number];

export interface RunReportDeps {
  runRepo: RunRepo;
  findingRepo: FindingRepo;
  testRunRepo?: Pick<TestRunRepo, "getByRunId">;
}

interface ReportFormatDetails {
  extension: string;
  contentType: string;
  contentSecurityPolicy?: string;
  render: (report: RunReport) => string;
}

export const REPORT_FORMAT_DETAILS: Record<ReportFormat, ReportFormatDetails> = {
  markdown: { extension: "md", contentType: "text/markdown; charset=utf-8", render: renderRunReportMarkdown },
  json: {
    extension: "json",
    contentType: "application/json; charset=utf-8",
    render: (report) => `${JSON.stringify(report, undefined, 2)}\n`,
  },
  html: {
    extension: "html",
    contentType: "text/html; charset=utf-8",
    contentSecurityPolicy: REPORT_CONTENT_SECURITY_POLICY,
    render: renderRunReportHtml,
  },
  junit: { extension: "xml", contentType: "application/xml; charset=utf-8", render: renderRunReportJunit },
};

export function renderRunReport(report: RunReport, format: ReportFormat): string {
  return REPORT_FORMAT_DETAILS[format].render(report);
}

export async function generateRunReport(runId: string, deps: RunReportDeps, format: ReportFormat): Promise<RunReport | undefined> {
  const run = await deps.runRepo.get(runId);
  if (!run) {
    return undefined;
  }
  const report = buildRunReport(run, await deps.findingRepo.listByRun(run.id), dayjs().toDate());
  const testRun = format === "junit" ? await deps.testRunRepo?.getByRunId(run.id) : undefined;
  return testRun ? { ...report, checks: buildReportChecks(testRun) } : report;
}
