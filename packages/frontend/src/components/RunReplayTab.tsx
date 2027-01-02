import { isExplorerRun, type RunStep } from "@silly-rabbit/shared";
import { useEffect, useRef, useState } from "react";
import type { RunDetail } from "../lib/apiClient.js";
import { isTerminalStatus } from "../lib/queries.js";
import { findActiveStepIndex, findAdjacentStep, resolveStepSeekOffsetMs, seekVideoToOffset } from "../lib/seekVideo.js";
import { RunStepTimeline } from "./RunStepTimeline.js";
import { RunVideoPlayer } from "./RunVideoPlayer.js";

interface RunReplayTabProps {
  run: RunDetail;
  initialOffsetMs?: number;
}

export function RunReplayTab({ run, initialOffsetMs }: RunReplayTabProps) {
  const showTimeline = !isExplorerRun(run);
  const steps = run.steps ?? [];
  const videoReference = useRef<HTMLVideoElement>(null);
  const [activeStepIndex, setActiveStepIndex] = useState<number | undefined>();

  useEffect(() => {
    if (initialOffsetMs !== undefined && videoReference.current) {
      seekVideoToOffset(videoReference.current, initialOffsetMs);
    }
  }, [initialOffsetMs]);

  function seekToStep(step: RunStep): void {
    if (step.videoOffsetMs === undefined || !videoReference.current) {
      return;
    }
    setActiveStepIndex(step.index);
    seekVideoToOffset(videoReference.current, resolveStepSeekOffsetMs(steps, step.videoOffsetMs));
  }

  function seekAction(direction: "previous" | "next"): (() => void) | undefined {
    const step = findAdjacentStep(steps, activeStepIndex, direction);
    return step && (() => seekToStep(step));
  }

  const hasStepControls = showTimeline && steps.filter((step) => step.videoOffsetMs !== undefined).length > 1;

  return (
    <div className="run-replay">
      {run.hasVideo ? (
        <RunVideoPlayer
          runId={run.id}
          videoReference={videoReference}
          stepControls={hasStepControls ? { onPrevious: seekAction("previous"), onNext: seekAction("next") } : undefined}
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
