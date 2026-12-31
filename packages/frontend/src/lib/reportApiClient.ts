import { request } from "./apiClient.js";

export const REPORT_FORMATS = ["markdown", "json", "html", "junit"] as const;

export type ReportFormat = (typeof REPORT_FORMATS)[number];

const OBJECT_URL_REVOKE_DELAY_MS = 1000;

const REPORT_FILE_EXTENSIONS: Record<ReportFormat, string> = { markdown: "md", json: "json", html: "html", junit: "xml" };

export function reportFileName(runId: string, format: ReportFormat): string {
  return `silly-rabbit-run-${runId}.${REPORT_FILE_EXTENSIONS[format]}`;
}

export async function downloadRunReport(runId: string, format: ReportFormat): Promise<void> {
  const response = await request(`/runs/${encodeURIComponent(runId)}/report?format=${format}`);
  const objectUrl = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = reportFileName(runId, format);
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), OBJECT_URL_REVOKE_DELAY_MS);
}
