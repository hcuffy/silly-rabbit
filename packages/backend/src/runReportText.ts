import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import type { ReportCategory } from "./runReportData.js";

dayjs.extend(utc);

export const CATEGORY_HEADINGS: Record<ReportCategory, string> = {
  SECURITY: "Security",
  PERFORMANCE: "Performance",
  UI_UX: "UI/UX",
  FUNCTIONAL: "Functional",
};

const TIMESTAMP_FORMAT = "YYYY-MM-DD HH:mm:ss [UTC]";
const SECONDS_PER_MINUTE = 60;

export function formatTimestamp(iso: string): string {
  return dayjs(iso).utc().format(TIMESTAMP_FORMAT);
}

export function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const seconds = totalSeconds % SECONDS_PER_MINUTE;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

export function formatMetric(value: number | undefined, unit: string): string {
  return value === undefined ? "n/a" : `${Number.isInteger(value) ? value : value.toFixed(3)}${unit}`;
}
