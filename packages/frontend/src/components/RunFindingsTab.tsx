import type { Finding, FindingStats, JudgeAccuracyStats, PerformanceSummary } from "@silly-rabbit/shared";
import type { FeedbackVerdict } from "../lib/apiClient.js";
import type { FindingFilters } from "../lib/findingFilters.js";
import { AuditSummaryPanel } from "./AuditSummaryPanel.js";
import { FindingCard } from "./FindingCard.js";
import { FindingFilterBar } from "./FindingFilterBar.js";

interface RunFindingsTabProps {
  allFindings: readonly Finding[];
  visibleFindings: readonly Finding[];
  performanceSummary: PerformanceSummary | undefined;
  stats: FindingStats;
  judgeAccuracy: JudgeAccuracyStats;
  filters: FindingFilters;
  onFiltersChange: (filters: FindingFilters) => void;
  activeIndex: number;
  onSelect: (index: number) => void;
  onFeedback: (findingId: string, verdict: FeedbackVerdict) => void;
  feedbackPendingId: string | undefined;
  onAcceptBaseline: (findingId: string) => void;
  videoOffsetFor?: (finding: Finding) => number | undefined;
  onJumpToVideo?: (offsetMs: number) => void;
}

export function RunFindingsTab(props: RunFindingsTabProps) {
  const { allFindings, visibleFindings, performanceSummary, stats, judgeAccuracy, filters, activeIndex, feedbackPendingId } = props;
  const { onFiltersChange, onSelect, onFeedback, onAcceptBaseline, videoOffsetFor, onJumpToVideo } = props;
  const hasScoredAccuracy = judgeAccuracy.agree + judgeAccuracy.disagree > 0;

  return (
    <div className="run-findings">
      <AuditSummaryPanel findings={allFindings} performanceSummary={performanceSummary} />
      <h3>Findings</h3>
      {allFindings.length === 0 && <p>No findings yet.</p>}
      {allFindings.length > 0 && (
        <>
          <FindingFilterBar findings={allFindings} filters={filters} onChange={onFiltersChange} />
          {visibleFindings.length === 0 && <p>No findings match these filters.</p>}
          <p className="finding-stats">
            {stats.newCount} new · {stats.suppressedCount} suppressed
          </p>
          {hasScoredAccuracy && (
            <p className="finding-stats">
              Judge accuracy (D8 findings with feedback only): {judgeAccuracy.agree} agree · {judgeAccuracy.disagree} disagree
            </p>
          )}
          <p className="triage-hint">
            Click a finding to select it and use its buttons. Keyboard: <kbd>1</kbd> confirmed issue · <kbd>2</kbd> intended behavior (explorer
            findings only) · <kbd>3</kbd> dismiss · <kbd>N</kbd>/<kbd>P</kbd> next/previous finding.
          </p>
          <ul className="finding-list" aria-label="Findings">
            {visibleFindings.map((finding, index) => (
              <FindingCard
                key={finding.id}
                finding={finding}
                isActive={index === activeIndex}
                onSelect={() => onSelect(index)}
                onFeedback={(verdict) => onFeedback(finding.id, verdict)}
                feedbackPending={feedbackPendingId === finding.id}
                onAcceptBaseline={() => onAcceptBaseline(finding.id)}
                videoOffsetMs={videoOffsetFor?.(finding)}
                onJumpToVideo={onJumpToVideo}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
