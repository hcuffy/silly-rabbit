import { useState, type KeyboardEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { LoadingSkeleton } from "../components/LoadingSkeleton.js";
import { RunHistoryFilters } from "../components/RunHistoryFilters.js";
import { RunId } from "../components/RunId.js";
import { StatusIcon } from "../components/StatusIcon.js";
import { useCyclesList } from "../lib/cycleQueries.js";
import { groupRunsByDay } from "../lib/dateGrouping.js";
import { formatCostUsd } from "../lib/formatCost.js";
import { formatTime } from "../lib/formatDateTime.js";
import { hostnameOf } from "../lib/hostnameOf.js";
import { useRunsList } from "../lib/queries.js";
import { DEFAULT_RUN_FILTERS, filterRuns } from "../lib/runFilters.js";
import { RUN_MODE_LABELS } from "../lib/runModeLabels.js";
import { computeRunNumber } from "../lib/runNumbering.js";
import { describeUnverifiedGoal, type Run } from "@silly-rabbit/shared";

function runLabel(run: Run, flatRunNumber: number | undefined, cycleNameById: Map<string, string>): string {
  if (run.cycleId && run.cycleRunNumber !== undefined) {
    return `${cycleNameById.get(run.cycleId) ?? "…"}, Run ${run.cycleRunNumber}`;
  }
  return `Run #${flatRunNumber}`;
}

const PAGE_SIZE = 25;

function handleRowKeyDown(event: KeyboardEvent<HTMLTableRowElement>, onSelect: () => void): void {
  if (event.target !== event.currentTarget) {
    return;
  }
  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }
  event.preventDefault();
  onSelect();
}

export function RunHistory() {
  const [offset, setOffset] = useState(0);
  const [filters, setFilters] = useState(DEFAULT_RUN_FILTERS);
  const navigate = useNavigate();
  const [searchParameters] = useSearchParams();
  const cycleId = searchParameters.get("cycleId") ?? undefined;
  const { data, isPending, isError, error } = useRunsList({ limit: PAGE_SIZE, offset, cycleId });
  const { data: cycles } = useCyclesList();
  const cycleNameById = new Map((cycles ?? []).map((cycle) => [cycle.id, cycle.name]));

  if (isPending) {
    return <LoadingSkeleton label="Loading run history…" lines={6} />;
  }
  if (isError) {
    return (
      <p className="form-error" role="alert">
        Failed to load runs: {error.message}
      </p>
    );
  }
  if (data.total === 0) {
    return (
      <p>
        No runs yet — <Link to="/">start your first audit</Link>.
      </p>
    );
  }

  const shownRuns = filterRuns(data.runs, filters);
  const dayGroups = groupRunsByDay(shownRuns);
  const pageStart = offset + 1;
  const pageEnd = offset + data.runs.length;
  const runNumberById = new Map(data.runs.map((run, index) => [run.id, computeRunNumber(offset, index)]));

  return (
    <>
      <RunHistoryFilters filters={filters} shownCount={shownRuns.length} loadedCount={data.runs.length} onChange={setFilters} />
      {shownRuns.length === 0 ? (
        <p>No runs on this page match these filters.</p>
      ) : (
        <div className="run-history__scroll">
          <table className="run-history">
            <thead>
              <tr>
                <th>#</th>
                <th>Run</th>
                <th>Target</th>
                <th>Mode</th>
                <th>Charter</th>
                <th>Status</th>
                <th>Triggered by</th>
                <th>Time</th>
                <th>Steps</th>
                <th>LLM calls</th>
                <th>Cost</th>
              </tr>
            </thead>
            {dayGroups.map((group) => (
              <tbody key={group.label}>
                <tr className="run-history__day-header">
                  <td colSpan={11}>{group.label}</td>
                </tr>
                {group.runs.map((run) => {
                  const runNumber = runNumberById.get(run.id);
                  const unverifiedGoalReason = describeUnverifiedGoal(run);
                  const goToDetail = () => void navigate(`/runs/${run.id}`, { state: { runNumber } });
                  return (
                    <tr key={run.id} onClick={goToDetail} onKeyDown={(event) => handleRowKeyDown(event, goToDetail)} tabIndex={0}>
                      <td className="run-history__number">{runNumber}</td>
                      <td>
                        <div className="run-history__run-label">{runLabel(run, runNumber, cycleNameById)}</div>
                        <RunId id={run.id} />
                      </td>
                      <td>{hostnameOf(run.targetBaseUrl)}</td>
                      <td>{RUN_MODE_LABELS[run.mode]}</td>
                      <td>{run.charter}</td>
                      <td>
                        <StatusIcon status={run.status} unverifiedGoalReason={unverifiedGoalReason} decorative={unverifiedGoalReason !== undefined} />
                        {unverifiedGoalReason && <span className="status-badge status-badge--unverified">Goal not verified</span>}
                      </td>
                      <td>{run.triggeredBy ?? "unknown"}</td>
                      <td>{formatTime(run.startedAt)}</td>
                      <td>{run.stepsUsed}</td>
                      <td>{run.llmCallsUsed}</td>
                      <td>{formatCostUsd(run.costUsd)}</td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
      )}
      <div className="run-history__pagination">
        <button type="button" className="button button--secondary" onClick={() => setOffset(Math.max(offset - PAGE_SIZE, 0))} disabled={offset === 0}>
          Previous
        </button>
        <span>
          {pageStart}–{pageEnd} of {data.total}
        </span>
        <button type="button" className="button button--secondary" onClick={() => setOffset(offset + PAGE_SIZE)} disabled={pageEnd >= data.total}>
          Next
        </button>
      </div>
    </>
  );
}
