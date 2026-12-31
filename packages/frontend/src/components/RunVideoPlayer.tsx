import { useRef, useState, type RefObject } from "react";
import { runVideoUrl } from "../lib/runLifecycleApiClient.js";

const PLAYBACK_SPEEDS: readonly number[] = [0.5, 1, 1.25, 1.5, 2, 4];

export interface VideoStepControls {
  onPrevious?: () => void;
  onNext?: () => void;
}

interface RunVideoPlayerProps {
  runId: string;
  videoReference?: RefObject<HTMLVideoElement | null>;
  onTimeUpdate?: (currentTimeSeconds: number) => void;
  stepControls?: VideoStepControls;
}

function StepButton({ label, onClick }: { label: string; onClick: (() => void) | undefined }) {
  return (
    <button type="button" className="button button--secondary button--small" aria-disabled={onClick === undefined} onClick={onClick}>
      {label}
    </button>
  );
}

export function RunVideoPlayer({ runId, videoReference, onTimeUpdate, stepControls }: RunVideoPlayerProps) {
  const ownReference = useRef<HTMLVideoElement>(null);
  const reference = videoReference ?? ownReference;
  const [speed, setSpeed] = useState(1);
  const speeds = PLAYBACK_SPEEDS.includes(speed) ? PLAYBACK_SPEEDS : [...PLAYBACK_SPEEDS, speed].toSorted((left, right) => left - right);

  function changeSpeed(nextSpeed: number): void {
    setSpeed(nextSpeed);
    if (reference.current) {
      reference.current.defaultPlaybackRate = nextSpeed;
      reference.current.playbackRate = nextSpeed;
    }
  }

  return (
    <section className="run-video" aria-label="Run video">
      <h3>Recording</h3>
      <video
        ref={reference}
        className="run-video__player"
        src={runVideoUrl(runId)}
        controls
        preload="metadata"
        crossOrigin="use-credentials"
        onTimeUpdate={(event) => onTimeUpdate?.(event.currentTarget.currentTime)}
        onSeeked={(event) => onTimeUpdate?.(event.currentTarget.currentTime)}
        onRateChange={(event) => setSpeed(event.currentTarget.playbackRate)}>
        Your browser does not support embedded video playback.
      </video>
      <div className="run-video__controls" role="group" aria-label="Playback controls">
        {stepControls && (
          <>
            <StepButton label="Previous step" onClick={stepControls.onPrevious} />
            <StepButton label="Next step" onClick={stepControls.onNext} />
          </>
        )}
        <label className="run-video__speed">
          Playback speed
          <select value={speed} onChange={(event) => changeSpeed(Number(event.target.value))}>
            {speeds.map((option) => (
              <option key={option} value={option}>
                {option}×
              </option>
            ))}
          </select>
        </label>
      </div>
    </section>
  );
}
