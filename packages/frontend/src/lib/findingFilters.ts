import type { Finding } from "@silly-rabbit/shared";
import { FINDING_CATEGORY_FILTERS, filterFindingsByCategory, type FindingCategoryFilter } from "./findingCategories.js";

export const FINDING_SEVERITY_FILTERS = ["ALL", "CRITICAL", "HIGH", "MEDIUM", "LOW", "WARNING"] as const;
export const FINDING_STATUS_FILTERS = ["OPEN", "DISMISSED", "RESOLVED", "ALL"] as const;

export type FindingSeverityFilter = (typeof FINDING_SEVERITY_FILTERS)[number];
export type FindingStatusFilter = (typeof FINDING_STATUS_FILTERS)[number];

export interface FindingFilters {
  category: FindingCategoryFilter;
  severity: FindingSeverityFilter;
  status: FindingStatusFilter;
}

export const FINDING_FILTER_OPTIONS: { [Dimension in keyof FindingFilters]: readonly FindingFilters[Dimension][] } = {
  category: FINDING_CATEGORY_FILTERS,
  severity: FINDING_SEVERITY_FILTERS,
  status: FINDING_STATUS_FILTERS,
};

export const DEFAULT_FINDING_FILTERS: FindingFilters = { category: "ALL", severity: "ALL", status: "OPEN" };

export function isDefaultFilters(filters: FindingFilters): boolean {
  return (Object.keys(DEFAULT_FINDING_FILTERS) as (keyof FindingFilters)[]).every((key) => filters[key] === DEFAULT_FINDING_FILTERS[key]);
}

export function isOpenFinding(finding: Finding): boolean {
  return finding.status === "NEW" || finding.status === "RECURRING";
}

function matchesStatus(finding: Finding, filter: FindingStatusFilter): boolean {
  switch (filter) {
    case "ALL":
      return true;
    case "OPEN":
      return isOpenFinding(finding);
    default:
      return finding.status === filter;
  }
}

export function filterFindings(findings: readonly Finding[], filters: FindingFilters): Finding[] {
  return filterFindingsByCategory(findings, filters.category).filter(
    (finding) => matchesStatus(finding, filters.status) && (filters.severity === "ALL" || finding.severity === filters.severity),
  );
}

export interface FilterOptionCount<Value extends string> {
  value: Value;
  count: number;
}

export function countFilterOptions<Dimension extends keyof FindingFilters>(
  findings: readonly Finding[],
  filters: FindingFilters,
  dimension: Dimension,
): FilterOptionCount<FindingFilters[Dimension]>[] {
  return FINDING_FILTER_OPTIONS[dimension].map((value) => ({ value, count: filterFindings(findings, { ...filters, [dimension]: value }).length }));
}
