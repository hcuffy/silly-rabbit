import type { Run } from "@silly-rabbit/shared";
import dayjs from "dayjs";
import { useEffect } from "react";
import { useConfirmSafetyCheck } from "../lib/queries.js";

interface SafetyCheckBannerProps {
  run: Pick<Run, "id" | "status" | "safetyPause">;
}

export function SafetyCheckBanner({ run }: SafetyCheckBannerProps) {
  const confirmMutation = useConfirmSafetyCheck();
  const pause = run.safetyPause;
  const pauseStartedAt = pause?.pausedAt.getTime();
  const { reset: resetConfirmation } = confirmMutation;
  useEffect(() => {
    resetConfirmation();
  }, [pauseStartedAt, resetConfirmation]);
  const decisionLocked = confirmMutation.isPending || confirmMutation.isSuccess;
  if (run.status !== "AWAITING_SAFETY_CONFIRMATION" || !pause) {
    return null;
  }

  return (
    <section className="safety-banner" role="alert" aria-label="Safety check awaiting confirmation">
      <h3>Paused: the model provider raised a safety check</h3>
      <p>
        {pause.providerId} · {pause.model} stopped before its next step. The run only continues if you approve it; it is never approved automatically.
      </p>
      <ul className="safety-banner__checks">
        {pause.checks.map((check, index) => (
          <li key={check.id ?? `${check.code ?? "check"}-${index}`}>
            {check.code && <strong>{check.code}: </strong>}
            {check.message}
          </li>
        ))}
      </ul>
      {pause.expiresAt && (
        <p className="field-note">If nobody answers by {dayjs(pause.expiresAt).format("HH:mm:ss")}, the run aborts at this check.</p>
      )}
      <div className="run-controls">
        <button
          type="button"
          className="button button--primary"
          disabled={decisionLocked}
          onClick={() => confirmMutation.mutate({ runId: run.id, decision: "approve" })}>
          Approve and continue
        </button>
        <button
          type="button"
          className="button button--destructive"
          disabled={decisionLocked}
          onClick={() => confirmMutation.mutate({ runId: run.id, decision: "abort" })}>
          Abort run at this check
        </button>
      </div>
      {confirmMutation.error && (
        <p className="form-error" role="alert">
          {confirmMutation.error.message}
        </p>
      )}
    </section>
  );
}
