import { DEFAULT_RUN_FILTERS, hasRunFilters, RUN_STATUS_FILTERS, type RunFilters } from "../lib/runFilters.js";

const STATUS_LABELS: Record<RunFilters["status"], string> = {
  ALL: "All statuses",
  PENDING: "Pending",
  RUNNING: "Running",
  AWAITING_SAFETY_CONFIRMATION: "Awaiting safety confirmation",
  COMPLETED: "Completed",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
};

interface RunHistoryFiltersProps {
  filters: RunFilters;
  shownCount: number;
  loadedCount: number;
  onChange: (filters: RunFilters) => void;
}

export function RunHistoryFilters({ filters, shownCount, loadedCount, onChange }: RunHistoryFiltersProps) {
  const unchanged = !hasRunFilters(filters);

  return (
    <div className="run-history__filters" role="search" aria-label="Filter runs on this page">
      <label>
        Search target or charter
        <input type="search" value={filters.text} onChange={(event) => onChange({ ...filters, text: event.target.value })} />
      </label>
      <label>
        Status
        <select value={filters.status} onChange={(event) => onChange({ ...filters, status: event.target.value as RunFilters["status"] })}>
          {RUN_STATUS_FILTERS.map((status) => (
            <option key={status} value={status}>
              {STATUS_LABELS[status]}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="button button--secondary button--small"
        aria-disabled={unchanged}
        onClick={unchanged ? undefined : () => onChange(DEFAULT_RUN_FILTERS)}>
        Clear filters
      </button>
      <span role="status">
        Showing {shownCount} of {loadedCount} runs on this page
      </span>
    </div>
  );
}
