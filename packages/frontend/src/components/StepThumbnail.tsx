import type { RunStep } from "@silly-rabbit/shared";
import { useState } from "react";
import { stepScreenshotUrl } from "../lib/runLifecycleApiClient.js";

interface StepThumbnailProps {
  runId: string;
  step: RunStep;
  onOpen: (step: RunStep, trigger: HTMLButtonElement) => void;
}

export function StepThumbnail({ runId, step, onOpen }: StepThumbnailProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return <p className="step-thumbnail step-thumbnail--missing">Screenshot unavailable</p>;
  }

  return (
    <button
      type="button"
      className="step-thumbnail"
      aria-label={`Enlarge screenshot of step ${step.index + 1}`}
      onClick={(event) => onOpen(step, event.currentTarget)}>
      <img
        className="step-thumbnail__image"
        src={stepScreenshotUrl(runId, step.index)}
        alt={`Screenshot of step ${step.index + 1}: ${step.title || step.url}`}
        loading="lazy"
        crossOrigin="use-credentials"
        onError={() => setFailed(true)}
      />
    </button>
  );
}
