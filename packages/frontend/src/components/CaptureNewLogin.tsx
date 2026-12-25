import { AuthProfileCaptureRequestSchema, type AuthProfileCaptureRequest, type AuthProfileCaptureStatus } from "@silly-rabbit/shared";
import { useState, type KeyboardEvent } from "react";
import { ApiError } from "../lib/apiClient.js";
import {
  useAuthProfileCapture,
  useCancelAuthProfileCapture,
  useConfirmAuthProfileCapture,
  useStartAuthProfileCapture,
} from "../lib/authProfileQueries.js";
import { defaultLoginName } from "../lib/defaultLoginName.js";
import { useCancelCaptureOnUnmount } from "../lib/useCancelCaptureOnUnmount.js";

const TERMINAL_MESSAGES: Partial<Record<AuthProfileCaptureStatus, string>> = {
  CANCELLED: "Capture cancelled.",
  CLOSED: "The capture window was closed before the login was saved.",
  TIMED_OUT: "The capture timed out before the login was saved.",
  FAILED: "Saving the login failed.",
};

interface CaptureNewLoginProps {
  targetUrl: string;
  onCaptured: (name: string) => void;
}

export function CaptureNewLogin({ targetUrl, onCaptured }: CaptureNewLoginProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState("");
  const [captureUrl, setCaptureUrl] = useState("");
  const [captureId, setCaptureId] = useState<string | undefined>(undefined);
  const [captureName, setCaptureName] = useState("");
  const [validationError, setValidationError] = useState<string | undefined>(undefined);
  const [savedName, setSavedName] = useState<string | undefined>(undefined);
  const [wasCancelled, setWasCancelled] = useState(false);
  const startMutation = useStartAuthProfileCapture();
  const captureQuery = useAuthProfileCapture(captureName, captureId);
  const confirmMutation = useConfirmAuthProfileCapture(captureName, captureId);
  const cancelMutation = useCancelAuthProfileCapture(captureName, captureId);
  const captureTracker = useCancelCaptureOnUnmount();
  const [savedWarning, setSavedWarning] = useState<string | undefined>(undefined);

  const status = captureQuery.data?.status;
  const isCapturing =
    captureId !== undefined && !captureQuery.isError && (status === undefined || status === "AWAITING_LOGIN" || status === "SAVING");
  const errorMessage = validationError ?? startMutation.error?.message ?? confirmMutation.error?.message ?? cancelMutation.error?.message;

  function handleOpen(): void {
    setName(defaultLoginName(targetUrl));
    setCaptureUrl(targetUrl.trim());
    setValidationError(undefined);
    setSavedName(undefined);
    setWasCancelled(false);
    setSavedWarning(undefined);
    setCaptureId(undefined);
    setIsOpen(true);
  }

  function handleStart(): void {
    const parsed = AuthProfileCaptureRequestSchema.safeParse({ name, targetUrl: captureUrl });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Invalid capture request.");
      return;
    }
    setValidationError(undefined);
    setWasCancelled(false);
    void startCapture(parsed.data);
  }

  async function startCapture(input: AuthProfileCaptureRequest): Promise<void> {
    try {
      const capture = await startMutation.mutateAsync(input);
      if (captureTracker.track(capture)) {
        setCaptureName(capture.name);
        setCaptureId(capture.captureId);
      }
    } catch (error) {
      if (error instanceof ApiError && error.code === "AUTH_PROFILE_EXISTS" && window.confirm(`Overwrite the saved login “${input.name}”?`)) {
        await startCapture({ ...input, overwrite: true });
      }
    }
  }

  function handleConfirm(): void {
    confirmMutation.mutate(undefined, {
      onSuccess: (capture) => {
        captureTracker.release();
        setSavedWarning(capture.warning);
        setIsOpen(false);
        setCaptureId(undefined);
        setSavedName(captureName);
        onCaptured(captureName);
      },
    });
  }

  function handleCancel(): void {
    cancelMutation.mutate(undefined, {
      onSuccess: () => {
        captureTracker.release();
        setCaptureId(undefined);
        setWasCancelled(true);
      },
    });
  }

  function handleFieldKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Enter") {
      event.preventDefault();
      handleStart();
    }
  }

  return (
    <div className="capture-new-login" aria-live="polite">
      {!isOpen && (
        <button type="button" className="button button--secondary" onClick={handleOpen}>
          Capture new login
        </button>
      )}
      {wasCancelled && <p className="field-note">{TERMINAL_MESSAGES.CANCELLED}</p>}
      {savedName && <p className="capture-new-login__result">{`Saved login “${savedName}” and selected it.`}</p>}
      {isOpen && !isCapturing && (
        <div className="capture-new-login__fields" role="group" aria-label="Capture new login">
          <label htmlFor="captureLoginName">Login name</label>
          <input id="captureLoginName" type="text" value={name} onChange={(event) => setName(event.target.value)} onKeyDown={handleFieldKeyDown} />
          <label htmlFor="captureLoginUrl">Login page URL</label>
          <input
            id="captureLoginUrl"
            type="text"
            inputMode="url"
            value={captureUrl}
            onChange={(event) => setCaptureUrl(event.target.value)}
            onKeyDown={handleFieldKeyDown}
            placeholder="https://app.example.com/login"
          />
          <div className="capture-new-login__actions">
            <button type="button" className="button button--primary" disabled={startMutation.isPending} onClick={handleStart}>
              {startMutation.isPending ? "Opening browser…" : "Open login browser"}
            </button>
            <button type="button" className="button button--secondary" onClick={() => setIsOpen(false)}>
              Close
            </button>
          </div>
          {status && TERMINAL_MESSAGES[status] && <p className="field-note">{TERMINAL_MESSAGES[status]}</p>}
        </div>
      )}
      {isOpen && isCapturing && (
        <div className="capture-new-login__fields" role="group" aria-label="Capture in progress">
          <p>A browser window opened on the server. Sign in there, then save the login.</p>
          <div className="capture-new-login__actions">
            <button
              type="button"
              className="button button--primary"
              disabled={confirmMutation.isPending || status === "SAVING"}
              onClick={handleConfirm}>
              {confirmMutation.isPending || status === "SAVING" ? "Saving…" : "Save login"}
            </button>
            <button type="button" className="button button--secondary" disabled={cancelMutation.isPending} onClick={handleCancel}>
              Cancel capture
            </button>
          </div>
        </div>
      )}
      {savedWarning && (
        <p className="form-error" role="alert">
          {savedWarning}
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
