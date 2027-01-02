import { formatVideoOffset, type Finding } from "@silly-rabbit/shared";
import { runVideoUrl } from "../lib/runLifecycleApiClient.js";
import { reproDownloadUrl, screenshotUrl, type FeedbackVerdict } from "../lib/apiClient.js";
import { FINDING_SEVERITY_LABELS, FINDING_TYPE_LABELS, FINDING_VERDICT_LABELS, formatAuditRule } from "../lib/findingLabels.js";
import { usePixelDiff } from "../lib/queries.js";
import { FindingChanges } from "./FindingChanges.js";
import { FindingEvidencePanel } from "./FindingEvidencePanel.js";
import { FindingTriageButtons } from "./FindingTriageButtons.js";

const HUMAN_VERDICT_LABELS: Record<NonNullable<Finding["humanVerdict"]>, string> = {
  confirmed_issue: "Confirmed issue",
  intended_behavior: "Marked intended",
};

interface FindingCardProps {
  finding: Finding;
  isActive?: boolean;
  onSelect?: () => void;
  onFeedback?: (verdict: FeedbackVerdict) => void;
  feedbackPending?: boolean;
  onAcceptBaseline?: () => void;
}

export function FindingCard(props: FindingCardProps) {
  const { finding, isActive = false, onSelect, onFeedback, feedbackPending = false, onAcceptBaseline } = props;
  const hasPixelDiffInputs = Boolean(finding.beforeScreenshotPath && finding.screenshotPath);
  const { data: pixelDiffScore } = usePixelDiff(finding.id, hasPixelDiffInputs);

  const categoryClass = finding.type === "SECURITY" || finding.type === "PERFORMANCE" ? ` finding-card--${finding.type.toLowerCase()}` : "";
  const verdictClass = finding.verdict ? ` finding-card--verdict-${finding.verdict.toLowerCase()}` : "";
  const headline = finding.audit ? formatAuditRule(finding.audit.rule) : FINDING_TYPE_LABELS[finding.type];

  return (
    <li
      className={`finding-card${categoryClass}${verdictClass}${isActive ? " finding-card--active" : ""}`}
      aria-current={isActive ? "true" : undefined}
      onClick={onSelect}
      onFocus={onSelect}>
      <div className="finding-card__header">
        <span className="finding-card__type">{headline}</span>
        {finding.audit && <span className="finding-card__rule">{FINDING_TYPE_LABELS[finding.type]}</span>}
        {finding.verdict && (
          <span className={`finding-card__verdict finding-card__verdict--${finding.verdict.toLowerCase()}`}>
            {FINDING_VERDICT_LABELS[finding.verdict]}
          </span>
        )}
        {finding.severity && (
          <span className={`finding-card__severity finding-card__severity--${finding.severity.toLowerCase()}`}>
            {FINDING_SEVERITY_LABELS[finding.severity]}
          </span>
        )}
        {finding.escalatedToOpus === true && <span className="finding-card__escalated">Opus</span>}
        {finding.confidence !== undefined && <span className="finding-card__confidence">confidence {Math.round(finding.confidence * 100)}%</span>}
        {finding.humanVerdict && <span className="finding-card__human-verdict">{HUMAN_VERDICT_LABELS[finding.humanVerdict]}</span>}
        {finding.status === "DISMISSED" && <span className="finding-card__status">Dismissed</span>}
      </div>
      {finding.audit && <p className="finding-card__audit">{finding.audit.summary}</p>}
      {finding.reasoning && <p className="finding-card__reasoning">{finding.reasoning}</p>}
      {finding.explanation && <p className="finding-card__explanation">{finding.explanation}</p>}
      <FindingChanges finding={finding} />
      <FindingEvidencePanel finding={finding} />
      {finding.screenshotPath && (
        <a className="finding-card__screenshot-link" href={screenshotUrl(finding.id)} target="_blank" rel="noreferrer">
          <img className="finding-card__screenshot" src={screenshotUrl(finding.id)} alt="Screenshot at time of finding" />
        </a>
      )}
      {pixelDiffScore !== undefined && <span className="finding-card__pixel-diff">pixel diff {(pixelDiffScore * 100).toFixed(1)}%</span>}
      {finding.videoRunId && finding.videoOffsetMs !== undefined && (
        <a
          className="finding-card__repro-link"
          href={`${runVideoUrl(finding.videoRunId)}#t=${Math.floor(finding.videoOffsetMs / 1000)}`}
          target="_blank"
          rel="noreferrer">
          Watch at {formatVideoOffset(finding.videoOffsetMs)}
        </a>
      )}
      {finding.reproSpecPath && (
        <a className="finding-card__repro-link" href={reproDownloadUrl(finding.id)} download>
          Download repro
        </a>
      )}
      {onFeedback && <FindingTriageButtons finding={finding} pending={feedbackPending} onFeedback={onFeedback} onAcceptBaseline={onAcceptBaseline} />}
    </li>
  );
}
