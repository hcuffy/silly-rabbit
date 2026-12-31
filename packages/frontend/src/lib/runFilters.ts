import { RUN_STATUSES, type Run, type RunStatus } from "@silly-rabbit/shared";

export interface RunFilters {
  text: string;
  status: RunStatus | "ALL";
}

export const DEFAULT_RUN_FILTERS: RunFilters = { text: "", status: "ALL" };

export const RUN_STATUS_FILTERS = ["ALL", ...RUN_STATUSES] as const;

export function hasRunFilters(filters: RunFilters): boolean {
  return filters.text !== DEFAULT_RUN_FILTERS.text || filters.status !== DEFAULT_RUN_FILTERS.status;
}

export function filterRuns<Item extends Pick<Run, "targetBaseUrl" | "charter" | "status">>(runs: readonly Item[], filters: RunFilters): Item[] {
  const needle = filters.text.trim().toLowerCase();
  return runs.filter(
    (run) =>
      (filters.status === "ALL" || run.status === filters.status) &&
      (needle.length === 0 || [run.targetBaseUrl, run.charter].some((value) => value.toLowerCase().includes(needle))),
  );
}
