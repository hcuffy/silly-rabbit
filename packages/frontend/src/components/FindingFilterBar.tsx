import type { Finding } from "@silly-rabbit/shared";
import { countFilterOptions, type FilterOptionCount, type FindingFilters } from "../lib/findingFilters.js";
import { FINDING_SEVERITY_LABELS } from "../lib/findingLabels.js";
import { FilterPillGroup, type FilterPillOption } from "./FilterPillGroup.js";

const CATEGORY_LABELS: Record<FindingFilters["category"], string> = {
  ALL: "All",
  SECURITY: "Security",
  PERFORMANCE: "Performance",
  OTHER: "Other",
};

const SEVERITY_FILTER_LABELS: Record<FindingFilters["severity"], string> = {
  ALL: "Any severity",
  ...FINDING_SEVERITY_LABELS,
};

const STATUS_FILTER_LABELS: Record<FindingFilters["status"], string> = {
  OPEN: "Open",
  DISMISSED: "Dismissed",
  RESOLVED: "Resolved",
  ALL: "All statuses",
};

function buildOptions<Value extends string>(counts: readonly FilterOptionCount<Value>[], labels: Record<Value, string>): FilterPillOption<Value>[] {
  return counts.map(({ value, count }) => ({ value, label: labels[value], count }));
}

interface FindingFilterBarProps {
  findings: readonly Finding[];
  filters: FindingFilters;
  onChange: (filters: FindingFilters) => void;
}

export function FindingFilterBar({ findings, filters, onChange }: FindingFilterBarProps) {
  const severityOptions = buildOptions(countFilterOptions(findings, filters, "severity"), SEVERITY_FILTER_LABELS).filter(
    (option) => option.value === "ALL" || option.value === filters.severity || option.count > 0,
  );

  return (
    <div className="finding-filters">
      <FilterPillGroup
        groupLabel="status"
        value={filters.status}
        options={buildOptions(countFilterOptions(findings, filters, "status"), STATUS_FILTER_LABELS)}
        onChange={(status) => onChange({ ...filters, status })}
      />
      <FilterPillGroup
        groupLabel="severity"
        value={filters.severity}
        options={severityOptions}
        onChange={(severity) => onChange({ ...filters, severity })}
      />
      <FilterPillGroup
        groupLabel="category"
        value={filters.category}
        options={buildOptions(countFilterOptions(findings, filters, "category"), CATEGORY_LABELS)}
        onChange={(category) => onChange({ ...filters, category })}
      />
    </div>
  );
}
