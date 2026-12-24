import { useMutation, type UseMutationResult } from "@tanstack/react-query";
import { downloadRunReport, type ReportFormat } from "./reportApiClient.js";

interface DownloadReportInput {
  runId: string;
  format: ReportFormat;
}

export function useDownloadRunReport(): UseMutationResult<void, Error, DownloadReportInput> {
  return useMutation({ mutationFn: ({ runId, format }: DownloadReportInput) => downloadRunReport(runId, format) });
}
