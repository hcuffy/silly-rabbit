import type { Finding } from "@silly-rabbit/shared";
import type { FeedbackVerdict } from "../lib/apiClient.js";

interface FindingTriageButtonsProps {
  finding: Finding;
  pending: boolean;
  onFeedback: (verdict: FeedbackVerdict) => void;
}

export function FindingTriageButtons({ finding, pending, onFeedback }: FindingTriageButtonsProps) {
  const canJudgeIntent = finding.featureId !== undefined;

  return (
    <div className="finding-card__triage" role="group" aria-label="Triage this finding">
      {canJudgeIntent && (
        <>
          <button
            type="button"
            className="button button--secondary button--small"
            aria-pressed={finding.humanVerdict === "confirmed_issue"}
            disabled={pending}
            title="Real issue (shortcut 1)"
            onClick={() => onFeedback("confirmed_issue")}>
            Confirm
          </button>
          <button
            type="button"
            className="button button--secondary button--small"
            aria-pressed={finding.humanVerdict === "intended_behavior"}
            disabled={pending}
            title="Working as designed (shortcut 2)"
            onClick={() => onFeedback("intended_behavior")}>
            Intended
          </button>
        </>
      )}
      <button
        type="button"
        className="button button--secondary button--small"
        disabled={pending || finding.status === "DISMISSED"}
        title="Not worth tracking (shortcut 3)"
        onClick={() => onFeedback("dismiss")}>
        Dismiss
      </button>
    </div>
  );
}
