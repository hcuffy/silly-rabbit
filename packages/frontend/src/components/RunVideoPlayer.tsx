import { runVideoUrl } from "../lib/runLifecycleApiClient.js";

export function RunVideoPlayer({ runId }: { runId: string }) {
  return (
    <section className="run-video" aria-label="Run video">
      <h3>Recording</h3>
      <video className="run-video__player" src={runVideoUrl(runId)} controls preload="metadata" crossOrigin="use-credentials">
        Your browser does not support embedded video playback.
      </video>
    </section>
  );
}
