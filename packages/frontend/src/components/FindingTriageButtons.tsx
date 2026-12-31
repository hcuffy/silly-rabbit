import type { Finding } from "@silly-rabbit/shared";
import type { ButtonHTMLAttributes } from "react";
import type { FeedbackVerdict } from "../lib/apiClient.js";

interface FindingTriageButtonsProps {
  finding: Finding;
  pending: boolean;
  onFeedback: (verdict: FeedbackVerdict) => void;
  onAcceptBaseline?: () => void;
}

interface TriageButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  unavailable: boolean;
}

function TriageButton({ unavailable, onClick, ...attributes }: TriageButtonProps) {
  return (
    <button
      type="button"
      className="button button--secondary button--small"
      aria-disabled={unavailable}
      onClick={unavailable ? undefined : onClick}
      {...attributes}
    />
  );
}

export function FindingTriageButtons({ finding, pending, onFeedback, onAcceptBaseline }: FindingTriageButtonsProps) {
  const canJudgeIntent = finding.featureId !== undefined;

  return (
    <div className="finding-card__triage" role="group" aria-label="Triage this finding">
      {canJudgeIntent && (
        <>
          <TriageButton
            aria-pressed={finding.humanVerdict === "confirmed_issue"}
            unavailable={pending}
            title="Real issue (shortcut 1)"
            onClick={() => onFeedback("confirmed_issue")}>
            Confirm
          </TriageButton>
          <TriageButton
            aria-pressed={finding.humanVerdict === "intended_behavior"}
            unavailable={pending}
            title="Working as designed (shortcut 2)"
            onClick={() => onFeedback("intended_behavior")}>
            Intended
          </TriageButton>
        </>
      )}
      <TriageButton
        unavailable={pending || finding.status === "DISMISSED"}
        title="Not worth tracking (shortcut 3)"
        onClick={() => onFeedback("dismiss")}>
        Dismiss
      </TriageButton>
      {onAcceptBaseline && finding.type === "STATE_DIVERGENCE" && (
        <TriageButton
          unavailable={pending || finding.status === "RESOLVED"}
          title="This change is intended: compare future runs against it"
          onClick={onAcceptBaseline}>
          Accept as baseline
        </TriageButton>
      )}
    </div>
  );
}
