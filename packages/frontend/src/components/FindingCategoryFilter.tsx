import { FINDING_CATEGORY_FILTERS, type FindingCategoryCounts, type FindingCategoryFilter as CategoryFilter } from "../lib/findingCategories.js";

const FILTER_LABELS: Record<CategoryFilter, string> = {
  ALL: "All",
  SECURITY: "Security",
  PERFORMANCE: "Performance",
  OTHER: "Other",
};

interface FindingCategoryFilterProps {
  value: CategoryFilter;
  counts: FindingCategoryCounts;
  onChange: (filter: CategoryFilter) => void;
}

export function FindingCategoryFilter({ value, counts, onChange }: FindingCategoryFilterProps) {
  return (
    <div className="category-filter" role="group" aria-label="Filter findings by category">
      {FINDING_CATEGORY_FILTERS.map((filter) => (
        <button
          key={filter}
          type="button"
          className={`category-filter__button${value === filter ? " category-filter__button--active" : ""}`}
          aria-pressed={value === filter}
          onClick={() => onChange(filter)}>
          {FILTER_LABELS[filter]} ({counts[filter]})
        </button>
      ))}
    </div>
  );
}
