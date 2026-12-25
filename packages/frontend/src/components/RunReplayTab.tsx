import { isExplorerRun, type RunStep } from "@silly-rabbit/shared";
import { useRef, useState } from "react";
import type { RunDetail } from "../lib/apiClient.js";
import { isTerminalStatus } from "../lib/queries.js";
import { findActiveStepIndex, resolveStepSeekOffsetMs, seekVideoToOffset } from "../lib/seekVideo.js";
import { RunStepTimeline } from "./RunStepTimeline.js";
import { RunVideoPlayer } from "./RunVideoPlayer.js";

export function RunReplayTab({ run }: { run: RunDetail }) {
  const showTimeline = !isExplorerRun(run);
  const steps = run.steps ?? [];
  const videoReference = useRef<HTMLVideoElement>(null);
  const [activeStepIndex, setActiveStepIndex] = useState<number | undefined>();

  function seekToStep(step: RunStep): void {
    if (step.videoOffsetMs === undefined || !videoReference.current) {
      return;
    }
    setActiveStepIndex(step.index);
    seekVideoToOffset(videoReference.current, resolveStepSeekOffsetMs(steps, step.videoOffsetMs));
  }

  return (
    <div className="run-replay">
      {run.hasVideo ? (
        <RunVideoPlayer
          runId={run.id}
          videoReference={videoReference}
          onTimeUpdate={(seconds) => setActiveStepIndex(findActiveStepIndex(steps, seconds))}
        />
      ) : (
        <p className="field-note run-replay__no-video">{isTerminalStatus(run.status) ? "No recording for this run." : "No recording yet."}</p>
      )}
      {showTimeline && (
        <RunStepTimeline
          runId={run.id}
          steps={steps}
          status={run.status}
          phase={run.phase}
          onSeek={run.hasVideo ? seekToStep : undefined}
          activeStepIndex={activeStepIndex}
        />
      )}
    </div>
  );
}
