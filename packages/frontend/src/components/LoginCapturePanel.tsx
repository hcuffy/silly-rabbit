import { useState } from "react";
import { formatDateTime } from "../lib/formatDateTime.js";
import { useCancelLoginCapture, useConfirmLoginCapture, useLoginCapture, useLoginState, useStartLoginCapture } from "../lib/loginStateQueries.js";
import type { LoginCaptureStatus } from "../lib/targetProfileApiClient.js";

const TERMINAL_MESSAGES: Partial<Record<LoginCaptureStatus, string>> = {
  SAVED: "Login saved.",
  CANCELLED: "Capture cancelled.",
  CLOSED: "The capture window was closed before the login was saved.",
  TIMED_OUT: "The capture timed out before the login was saved.",
  FAILED: "Saving the login failed.",
};

function describeSavedLogin(capturedAt: Date, name: string | undefined): string {
  const label = name ? `Saved login “${name}”` : "Saved login";
  return `${label} captured ${formatDateTime(capturedAt)}.`;
}

export function LoginCapturePanel({ profileId }: { profileId: string }) {
  const [captureId, setCaptureId] = useState<string | undefined>(undefined);
  const loginState = useLoginState(profileId);
  const startMutation = useStartLoginCapture(profileId);
  const captureQuery = useLoginCapture(profileId, captureId);
  const confirmMutation = useConfirmLoginCapture(profileId, captureId);
  const cancelMutation = useCancelLoginCapture(profileId, captureId);

  const status = captureQuery.data?.status;
  const isCaptureLost = captureQuery.isError;
  const isCapturing = captureId !== undefined && !isCaptureLost && (status === undefined || status === "AWAITING_LOGIN" || status === "SAVING");
  const errorMessage = startMutation.error?.message ?? confirmMutation.error?.message ?? cancelMutation.error?.message ?? captureQuery.error?.message;
  const capturedAt = loginState.data?.metadata ? new Date(loginState.data.metadata.capturedAt) : undefined;

  function handleStart(): void {
    startMutation.mutate(undefined, { onSuccess: (capture) => setCaptureId(capture.captureId) });
  }

  return (
    <div className="login-capture" aria-live="polite">
      <p className="login-capture__status">
        {capturedAt ? describeSavedLogin(capturedAt, loginState.data?.metadata?.authProfile) : "No saved login for this profile."}
      </p>
      {!isCapturing && (
        <button type="button" className="button button--secondary" disabled={startMutation.isPending} onClick={handleStart}>
          {startMutation.isPending ? "Opening browser…" : "Capture Login"}
        </button>
      )}
      {isCapturing && (
        <>
          <p>A browser window opened on the server. Sign in there, then save the login.</p>
          <button
            type="button"
            className="button button--primary"
            disabled={confirmMutation.isPending || status === "SAVING"}
            onClick={() => confirmMutation.mutate()}>
            {confirmMutation.isPending || status === "SAVING" ? "Saving…" : "Save login"}
          </button>
          <button type="button" className="button button--secondary" disabled={cancelMutation.isPending} onClick={() => cancelMutation.mutate()}>
            Cancel capture
          </button>
        </>
      )}
      {!isCapturing && status && TERMINAL_MESSAGES[status] && <p className="login-capture__result">{TERMINAL_MESSAGES[status]}</p>}
      {!isCapturing && captureQuery.data?.warning && (
        <p className="form-error" role="alert">
          {captureQuery.data.warning}
        </p>
      )}
      {errorMessage && (
        <p className="form-error" role="alert">
          {errorMessage}
        </p>
      )}
    </div>
  );
}
