import type { FeedbackVerdict } from "../lib/apiClient.js";
import type { FindingTriage } from "../lib/useFindingTriage.js";

const TRIAGE_DONE_LABELS: Record<FeedbackVerdict, string> = {
  confirmed_issue: "Finding confirmed.",
  intended_behavior: "Finding marked as intended.",
  dismiss: "Finding dismissed.",
};

export function TriageStatus({ triage }: { triage: FindingTriage }) {
  return (
    <>
      {triage.feedbackError && (
        <p className="form-error" role="alert">
          Failed to save triage: {triage.feedbackError}
        </p>
      )}
      {triage.undoError && (
        <p className="form-error" role="alert">
          Failed to undo triage: {triage.undoError}
        </p>
      )}
      {triage.acceptError && (
        <p className="form-error" role="alert">
          Failed to accept baseline: {triage.acceptError}
        </p>
      )}
      {triage.lastTriage && (
        <p className="triage-undo" role="status">
          {TRIAGE_DONE_LABELS[triage.lastTriage.verdict]}{" "}
          <button type="button" className="button button--secondary button--small" disabled={triage.undoPending} onClick={triage.undoLastTriage}>
            Undo
          </button>
        </p>
      )}
    </>
  );
}
