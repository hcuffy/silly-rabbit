import { computeFindingStats, computeJudgeAccuracy } from "@silly-rabbit/shared";
import { useEffect, useState } from "react";
import { LoadingSkeleton } from "../components/LoadingSkeleton.js";
import { RunDetailsTab } from "../components/RunDetailsTab.js";
import { RunFindingsTab } from "../components/RunFindingsTab.js";
import { RunHeader } from "../components/RunHeader.js";
import { RunReplayTab } from "../components/RunReplayTab.js";
import { SafetyCheckBanner } from "../components/SafetyCheckBanner.js";
import { panelId, TabList, tabId, type TabDefinition } from "../components/Tabs.js";
import type { FeedbackVerdict, TriageSnapshot } from "../lib/apiClient.js";
import { useCycle } from "../lib/cycleQueries.js";
import { DEFAULT_FINDING_FILTERS, filterFindings, isOpenFinding, type FindingFilters } from "../lib/findingFilters.js";
import { isTerminalStatus, useFindingFeedback, useRunDetail, useTargetStats } from "../lib/queries.js";
import { useUndoFindingFeedback } from "../lib/undoFeedbackQueries.js";
import { useTriageShortcuts } from "../lib/useTriageShortcuts.js";

type RunTab = "findings" | "replay" | "details";

const RUN_TABS: readonly TabDefinition<RunTab>[] = [
  { id: "findings", label: "Findings" },
  { id: "replay", label: "Replay" },
  { id: "details", label: "Details" },
];

const TAB_ID_PREFIX = "run-detail";

const TRIAGE_DONE_LABELS: Record<FeedbackVerdict, string> = {
  confirmed_issue: "Finding confirmed.",
  intended_behavior: "Finding marked as intended.",
  dismiss: "Finding dismissed.",
};

interface RunDetailProps {
  runId: string;
  runNumber?: number;
  onDeleted?: () => void;
}

export function RunDetail({ runId, runNumber, onDeleted }: RunDetailProps) {
  const runQuery = useRunDetail(runId);
  const feedbackMutation = useFindingFeedback(runId);
  const undoMutation = useUndoFindingFeedback(runId);
  const [lastTriage, setLastTriage] = useState<TriageSnapshot | undefined>(undefined);
  const [activeFindingIndex, setActiveFindingIndex] = useState(0);
  const [filters, setFilters] = useState<FindingFilters>(DEFAULT_FINDING_FILTERS);
  const [chosenTab, setChosenTab] = useState<RunTab | undefined>(undefined);

  const run = runQuery.data;
  const allFindings = run?.findings ?? [];
  const visibleFindings = filterFindings(allFindings, filters);
  const clampedActiveIndex = Math.min(activeFindingIndex, Math.max(visibleFindings.length - 1, 0));
  const activeTab: RunTab = chosenTab ?? (isTerminalStatus(run?.status) ? "findings" : "replay");
  const targetStats = useTargetStats(run?.targetBaseUrl).data;
  const cycleName = useCycle(run?.cycleId).data?.name;

  useEffect(() => {
    setActiveFindingIndex(0);
    setFilters(DEFAULT_FINDING_FILTERS);
    setChosenTab(undefined);
    setLastTriage(undefined);
  }, [runId]);

  function submitFeedback(findingId: string, verdict: FeedbackVerdict): void {
    const finding = allFindings.find((candidate) => candidate.id === findingId);
    if (!finding) {
      return;
    }
    const snapshot: TriageSnapshot = { findingId, verdict, previousStatus: finding.status, previousHumanVerdict: finding.humanVerdict };
    undoMutation.reset();
    feedbackMutation.mutate({ findingId, verdict }, { onSuccess: () => setLastTriage(snapshot) });
  }

  function undoLastTriage(): void {
    if (lastTriage) {
      undoMutation.mutate(lastTriage, { onSuccess: () => setLastTriage(undefined) });
    }
  }

  useTriageShortcuts({
    findings: activeTab === "findings" ? visibleFindings : [],
    activeIndex: clampedActiveIndex,
    onNavigate: setActiveFindingIndex,
    onFeedback: submitFeedback,
  });

  if (runQuery.isPending) {
    return <LoadingSkeleton label="Loading run…" />;
  }
  if (runQuery.isError) {
    return (
      <p className="form-error" role="alert">
        Failed to load run: {runQuery.error.message}
      </p>
    );
  }

  const loadedRun = runQuery.data;
  const runLabel =
    loadedRun.cycleId && loadedRun.cycleRunNumber !== undefined
      ? `${cycleName ?? "…"}, Run ${loadedRun.cycleRunNumber}`
      : `Run${runNumber === undefined ? "" : ` #${runNumber}`}`;

  return (
    <section className="run-detail">
      <RunHeader run={loadedRun} runLabel={runLabel} openFindingCount={allFindings.filter(isOpenFinding).length} onDeleted={() => onDeleted?.()} />
      <SafetyCheckBanner run={loadedRun} />
      {loadedRun.error && (
        <p className="form-error" role="alert">
          Error: {loadedRun.error}
        </p>
      )}
      {feedbackMutation.isError && (
        <p className="form-error" role="alert">
          Failed to save triage: {feedbackMutation.error.message}
        </p>
      )}
      {undoMutation.isError && (
        <p className="form-error" role="alert">
          Failed to undo triage: {undoMutation.error.message}
        </p>
      )}
      {lastTriage && (
        <p className="triage-undo" role="status">
          {TRIAGE_DONE_LABELS[lastTriage.verdict]}{" "}
          <button type="button" className="button button--secondary button--small" disabled={undoMutation.isPending} onClick={undoLastTriage}>
            Undo
          </button>
        </p>
      )}
      <TabList label="Run sections" idPrefix={TAB_ID_PREFIX} tabs={RUN_TABS} activeId={activeTab} onChange={setChosenTab} />
      <div id={panelId(TAB_ID_PREFIX, activeTab)} role="tabpanel" aria-labelledby={tabId(TAB_ID_PREFIX, activeTab)}>
        {activeTab === "findings" && (
          <RunFindingsTab
            allFindings={allFindings}
            visibleFindings={visibleFindings}
            performanceSummary={loadedRun.performanceSummary}
            stats={computeFindingStats(allFindings)}
            judgeAccuracy={computeJudgeAccuracy(allFindings)}
            filters={filters}
            onFiltersChange={setFilters}
            activeIndex={clampedActiveIndex}
            onSelect={setActiveFindingIndex}
            onFeedback={submitFeedback}
            feedbackPendingId={feedbackMutation.isPending ? feedbackMutation.variables.findingId : undefined}
          />
        )}
        {activeTab === "replay" && <RunReplayTab run={loadedRun} />}
        {activeTab === "details" && <RunDetailsTab run={loadedRun} targetStats={targetStats} />}
      </div>
    </section>
  );
}
