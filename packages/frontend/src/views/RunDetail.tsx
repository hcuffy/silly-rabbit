import { computeFindingStats, computeJudgeAccuracy } from "@silly-rabbit/shared";
import { useEffect, useState } from "react";
import { LoadingSkeleton } from "../components/LoadingSkeleton.js";
import { RunDetailsTab } from "../components/RunDetailsTab.js";
import { RunFindingsTab } from "../components/RunFindingsTab.js";
import { RunArtifactsPanel } from "../components/RunArtifactsPanel.js";
import { RunOutcomeBanner } from "../components/RunOutcomeBanner.js";
import { RunHeader } from "../components/RunHeader.js";
import { RunReplayTab } from "../components/RunReplayTab.js";
import { SafetyCheckBanner } from "../components/SafetyCheckBanner.js";
import { TriageStatus } from "../components/TriageStatus.js";
import { panelId, TabList, tabId, type TabDefinition } from "../components/Tabs.js";
import { useCycle } from "../lib/cycleQueries.js";
import { DEFAULT_FINDING_FILTERS, filterFindings, isOpenFinding, type FindingFilters } from "../lib/findingFilters.js";
import { isTerminalStatus, useRunDetail, useTargetStats } from "../lib/queries.js";
import { useFindingTriage } from "../lib/useFindingTriage.js";
import { useTriageShortcuts } from "../lib/useTriageShortcuts.js";

type RunTab = "findings" | "replay" | "details";

const RUN_TABS: readonly TabDefinition<RunTab>[] = [
  { id: "findings", label: "Findings" },
  { id: "replay", label: "Replay" },
  { id: "details", label: "Details" },
];

const TAB_ID_PREFIX = "run-detail";

interface RunDetailProps {
  runId: string;
  runNumber?: number;
  onDeleted?: () => void;
}

export function RunDetail({ runId, runNumber, onDeleted }: RunDetailProps) {
  const runQuery = useRunDetail(runId);
  const [activeFindingIndex, setActiveFindingIndex] = useState(0);
  const [filters, setFilters] = useState<FindingFilters>(DEFAULT_FINDING_FILTERS);
  const [chosenTab, setChosenTab] = useState<RunTab | undefined>(undefined);
  const [jumpOffsetMs, setJumpOffsetMs] = useState<number | undefined>(undefined);

  const run = runQuery.data;
  const allFindings = run?.findings ?? [];
  const visibleFindings = filterFindings(allFindings, filters);
  const clampedActiveIndex = Math.min(activeFindingIndex, Math.max(visibleFindings.length - 1, 0));
  const activeTab: RunTab = chosenTab ?? (isTerminalStatus(run?.status) ? "findings" : "replay");
  const triage = useFindingTriage(runId, allFindings);
  const targetStats = useTargetStats(run?.targetBaseUrl).data;
  const cycleName = useCycle(run?.cycleId).data?.name;

  useEffect(() => {
    setActiveFindingIndex(0);
    setFilters(DEFAULT_FINDING_FILTERS);
    setChosenTab(undefined);
    setJumpOffsetMs(undefined);
  }, [runId]);

  useTriageShortcuts({
    findings: activeTab === "findings" ? visibleFindings : [],
    activeIndex: clampedActiveIndex,
    onNavigate: setActiveFindingIndex,
    onFeedback: triage.submitFeedback,
  });

  if (runQuery.isPending) {
    return <LoadingSkeleton label="Loading run…" />;
  }
  if (!runQuery.data) {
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
      {loadedRun.status === "COMPLETED" && <RunOutcomeBanner steps={loadedRun.steps ?? []} findings={allFindings} />}
      {isTerminalStatus(loadedRun.status) && <RunArtifactsPanel run={loadedRun} />}
      <TriageStatus triage={triage} />
      <TabList
        label="Run sections"
        idPrefix={TAB_ID_PREFIX}
        tabs={RUN_TABS}
        activeId={activeTab}
        onChange={(tab) => {
          setJumpOffsetMs(undefined);
          setChosenTab(tab);
        }}
      />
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
            onFeedback={triage.submitFeedback}
            feedbackPendingId={triage.pendingFindingId}
            onAcceptBaseline={triage.acceptBaseline}
            videoOffsetFor={(finding) =>
              loadedRun.hasVideo ? loadedRun.steps?.find((step) => step.index === finding.stepIndex)?.videoOffsetMs : undefined
            }
            onJumpToVideo={(offsetMs) => {
              setJumpOffsetMs(offsetMs);
              setChosenTab("replay");
            }}
          />
        )}
        {activeTab === "replay" && <RunReplayTab run={loadedRun} initialOffsetMs={jumpOffsetMs} />}
        {activeTab === "details" && <RunDetailsTab run={loadedRun} targetStats={targetStats} />}
      </div>
    </section>
  );
}
