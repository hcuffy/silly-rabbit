import { isExplorerRun } from "@silly-rabbit/shared";
import type { RunDetail } from "../lib/apiClient.js";
import { isTerminalStatus } from "../lib/queries.js";
import { RunStepTimeline } from "./RunStepTimeline.js";
import { RunVideoPlayer } from "./RunVideoPlayer.js";

export function RunReplayTab({ run }: { run: RunDetail }) {
  const showTimeline = !isExplorerRun(run);

  return (
    <div className="run-replay">
      {run.hasVideo ? (
        <RunVideoPlayer runId={run.id} />
      ) : (
        <p className="field-note run-replay__no-video">{isTerminalStatus(run.status) ? "No recording for this run." : "No recording yet."}</p>
      )}
      {showTimeline && <RunStepTimeline steps={run.steps ?? []} status={run.status} />}
    </div>
  );
}
