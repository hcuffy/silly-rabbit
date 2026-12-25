import type { RunStep } from "@silly-rabbit/shared";
import { useEffect, useRef, useState } from "react";
import { stepScreenshotUrl } from "../lib/runLifecycleApiClient.js";

interface StepScreenshotDialogProps {
  runId: string;
  step: RunStep;
  onClose: () => void;
}

export function StepScreenshotDialog({ runId, step, onClose }: StepScreenshotDialogProps) {
  const dialogReference = useRef<HTMLDialogElement>(null);
  const [failed, setFailed] = useState(false);
  const label = `Screenshot of step ${step.index + 1}: ${step.title || step.url}`;

  useEffect(() => {
    const dialog = dialogReference.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }, []);

  return (
    <dialog
      ref={dialogReference}
      className="step-preview"
      aria-label={label}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          event.currentTarget.close();
        }
      }}>
      <div className="step-preview__content">
        <div className="step-preview__header">
          <p className="step-preview__title">{label}</p>
          <button type="button" className="button button--secondary" onClick={() => dialogReference.current?.close()}>
            Close
          </button>
        </div>
        {failed ? (
          <p className="field-note">Screenshot unavailable</p>
        ) : (
          <img
            className="step-preview__image"
            src={stepScreenshotUrl(runId, step.index)}
            alt={label}
            crossOrigin="use-credentials"
            onError={() => setFailed(true)}
          />
        )}
      </div>
    </dialog>
  );
}
