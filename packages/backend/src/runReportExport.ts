import dayjs from "dayjs";
import type { FindingRepo } from "./repos/findingRepo.js";
import type { RunRepo } from "./repos/runRepo.js";
import { buildRunReport, type RunReport } from "./runReportData.js";
import { renderRunReportMarkdown } from "./runReportMarkdown.js";

export const REPORT_FORMATS = ["markdown", "json"] as const;

export type ReportFormat = (typeof REPORT_FORMATS)[number];

export interface RunReportDeps {
  runRepo: RunRepo;
  findingRepo: FindingRepo;
}

export const REPORT_FORMAT_DETAILS: Record<ReportFormat, { extension: string; contentType: string }> = {
  markdown: { extension: "md", contentType: "text/markdown; charset=utf-8" },
  json: { extension: "json", contentType: "application/json; charset=utf-8" },
};

export function renderRunReport(report: RunReport, format: ReportFormat): string {
  return format === "json" ? `${JSON.stringify(report, undefined, 2)}\n` : renderRunReportMarkdown(report);
}

export async function generateRunReport(runId: string, deps: RunReportDeps): Promise<RunReport | undefined> {
  const run = await deps.runRepo.get(runId);
  if (!run) {
    return undefined;
  }
  return buildRunReport(run, await deps.findingRepo.listByRun(run.id), dayjs().toDate());
}
