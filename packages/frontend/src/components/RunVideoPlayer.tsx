import type { RefObject } from "react";
import { runVideoUrl } from "../lib/runLifecycleApiClient.js";

interface RunVideoPlayerProps {
  runId: string;
  videoReference?: RefObject<HTMLVideoElement | null>;
  onTimeUpdate?: (currentTimeSeconds: number) => void;
}

export function RunVideoPlayer({ runId, videoReference, onTimeUpdate }: RunVideoPlayerProps) {
  return (
    <section className="run-video" aria-label="Run video">
      <h3>Recording</h3>
      <video
        ref={videoReference}
        className="run-video__player"
        src={runVideoUrl(runId)}
        controls
        preload="metadata"
        crossOrigin="use-credentials"
        onTimeUpdate={(event) => onTimeUpdate?.(event.currentTarget.currentTime)}
        onSeeked={(event) => onTimeUpdate?.(event.currentTarget.currentTime)}>
        Your browser does not support embedded video playback.
      </video>
    </section>
  );
}
