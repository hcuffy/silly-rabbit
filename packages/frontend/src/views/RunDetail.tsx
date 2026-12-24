import { computeFindingStats, computeJudgeAccuracy, isExplorerRun } from "@silly-rabbit/shared";
import { useEffect, useState } from "react";
import { AgentSummaryPanel } from "../components/AgentSummaryPanel.js";
import { AllowedActionsPanel } from "../components/AllowedActionsPanel.js";
import { AuditSummaryPanel } from "../components/AuditSummaryPanel.js";
import { FindingCard } from "../components/FindingCard.js";
import { FindingCategoryFilter } from "../components/FindingCategoryFilter.js";
import { JudgeEvidencePanel } from "../components/JudgeEvidencePanel.js";
import { LlmUsagePanel } from "../components/LlmUsagePanel.js";
import { RunBadges } from "../components/RunBadges.js";
import { RunId } from "../components/RunId.js";
import { RunLifecycleControls } from "../components/RunLifecycleControls.js";
import { RunReportExport } from "../components/RunReportExport.js";
import { RunStepTimeline } from "../components/RunStepTimeline.js";
import { RunVideoPlayer } from "../components/RunVideoPlayer.js";
import { SafetyCheckBanner } from "../components/SafetyCheckBanner.js";
import { StatusBadge } from "../components/StatusBadge.js";
import { TestRunSection } from "../components/TestRunSection.js";
import type { FeedbackVerdict } from "../lib/apiClient.js";
import { countFindingsByCategory, filterFindingsByCategory, type FindingCategoryFilter as CategoryFilter } from "../lib/findingCategories.js";
import { formatDateTime } from "../lib/formatDateTime.js";
import { useCycle } from "../lib/cycleQueries.js";
import { useFindingFeedback, useRunDetail, useTargetStats } from "../lib/queries.js";
import { useTriageShortcuts } from "../lib/useTriageShortcuts.js";

interface RunDetailProps {
  runId: string;
  runNumber?: number;
  onDeleted?: () => void;
}

export function RunDetail({ runId, runNumber, onDeleted }: RunDetailProps) {
  const runQuery = useRunDetail(runId);
  const feedbackMutation = useFindingFeedback(runId);
  const [activeFindingIndex, setActiveFindingIndex] = useState(0);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("ALL");

  const allFindings = runQuery.data?.findings ?? [];
  const categoryCounts = countFindingsByCategory(allFindings);
  const findings = filterFindingsByCategory(allFindings, categoryFilter);
  const clampedActiveIndex = Math.min(activeFindingIndex, Math.max(findings.length - 1, 0));
  const findingStats = computeFindingStats(allFindings);
  const judgeAccuracy = computeJudgeAccuracy(allFindings);
  const hasScoredAccuracy = judgeAccuracy.agree + judgeAccuracy.disagree > 0;
  const targetStatsQuery = useTargetStats(runQuery.data?.targetBaseUrl);
  const targetStats = targetStatsQuery.data;
  const hasScoredTargetAccuracy = targetStats !== undefined && targetStats.agree + targetStats.disagree > 0;
  const cycleQuery = useCycle(runQuery.data?.cycleId);

  useEffect(() => {
    setActiveFindingIndex(0);
    setCategoryFilter("ALL");
  }, [runId]);

  useTriageShortcuts({
    findings,
    activeIndex: clampedActiveIndex,
    onNavigate: setActiveFindingIndex,
    onFeedback: (findingId: string, verdict: FeedbackVerdict) => feedbackMutation.mutate({ findingId, verdict }),
  });

  if (runQuery.isPending) {
    return <p>Loading run…</p>;
  }
  if (runQuery.isError) {
    return (
      <p className="form-error" role="alert">
        Failed to load run: {runQuery.error.message}
      </p>
    );
  }

  const run = runQuery.data;
  const headerText =
    run.cycleId && run.cycleRunNumber !== undefined
      ? `${cycleQuery.data?.name ?? "…"}, Run ${run.cycleRunNumber}`
      : `Run detail${runNumber !== undefined ? ` #${runNumber}` : ""}`;

  return (
    <section className="run-detail">
      <h2>{headerText}</h2>
      <p>
        <RunId id={run.id} /> — <StatusBadge status={run.status} /> — {run.charter}
      </p>
      <RunBadges mode={run.mode} authOutcome={run.authOutcome} />
      <RunLifecycleControls run={run} onDeleted={() => onDeleted?.()} />
      <RunReportExport runId={run.id} />
      <SafetyCheckBanner run={run} />
      <p>Target: {run.targetBaseUrl}</p>
      {targetStats && (
        <p className="finding-stats">
          Across all runs against this target: {targetStats.newCount} new · {targetStats.suppressedCount} suppressed all-time
        </p>
      )}
      {hasScoredTargetAccuracy && targetStats && (
        <p className="finding-stats">
          Judge accuracy all-time (D8 findings with feedback only): {targetStats.agree} agree · {targetStats.disagree} disagree
        </p>
      )}
      <p>
        Triggered by: {run.triggeredBy ?? "unknown"} · Started: {formatDateTime(run.startedAt)}
      </p>
      <p>
        Steps: {run.stepsUsed} · LLM calls: {run.llmCallsUsed} · Cost: ${run.costUsd.toFixed(4)}
      </p>
      {run.error && (
        <p className="form-error" role="alert">
          Error: {run.error}
        </p>
      )}

      {run.allowedActions && <AllowedActionsPanel allowedActions={run.allowedActions} />}
      {run.agent && <AgentSummaryPanel summary={run.agent} />}
      {run.judgeEvidence && <JudgeEvidencePanel evidence={run.judgeEvidence} />}
      {run.llmUsage && <LlmUsagePanel usage={run.llmUsage} />}
      <AuditSummaryPanel findings={allFindings} performanceSummary={run.performanceSummary} />

      {run.hasVideo && <RunVideoPlayer runId={run.id} />}
      {!isExplorerRun(run) && <RunStepTimeline steps={run.steps ?? []} status={run.status} />}

      {run.testRun && <TestRunSection testRun={run.testRun} />}

      <h3>Findings</h3>
      {allFindings.length === 0 && <p>No findings yet.</p>}
      {allFindings.length > 0 && (
        <>
          <FindingCategoryFilter value={categoryFilter} counts={categoryCounts} onChange={setCategoryFilter} />
          {findings.length === 0 && <p>No findings in this category.</p>}
          <p className="finding-stats">
            {findingStats.newCount} new · {findingStats.suppressedCount} suppressed
          </p>
          {hasScoredAccuracy && (
            <p className="finding-stats">
              Judge accuracy (D8 findings with feedback only): {judgeAccuracy.agree} agree · {judgeAccuracy.disagree} disagree
            </p>
          )}
          <p className="triage-hint">
            Keyboard: <kbd>1</kbd> confirmed issue · <kbd>2</kbd> intended behavior (explorer findings only) · <kbd>3</kbd> dismiss · <kbd>N</kbd>/
            <kbd>P</kbd> next/previous finding.
          </p>
          <ul className="finding-list">
            {findings.map((finding, index) => (
              <FindingCard key={finding.id} finding={finding} isActive={index === clampedActiveIndex} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
