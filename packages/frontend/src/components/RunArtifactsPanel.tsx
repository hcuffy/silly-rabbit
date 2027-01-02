import type { RunDetail } from "../lib/apiClient.js";
import { runTraceUrl, runVideoUrl } from "../lib/runLifecycleApiClient.js";

export function RunArtifactsPanel({ run }: { run: RunDetail }) {
  const traceFileName = `trace-${run.id}.zip`;
  return (
    <section className="run-artifacts" aria-label="Debugging artifacts">
      <h3>Debugging artifacts</h3>
      {run.hasVideo && (
        <p>
          <a href={runVideoUrl(run.id)} target="_blank" rel="noreferrer">
            Open video
          </a>
        </p>
      )}
      {run.hasTrace ? (
        <>
          <p>
            <a href={runTraceUrl(run.id)} download={traceFileName}>
              Download trace.zip
            </a>{" "}
            (holds page content and session cookies)
          </p>
          <p>
            Open it with <code>npx playwright show-trace {traceFileName}</code>
          </p>
        </>
      ) : (
        <p className="field-note">
          No trace for this run. Set <code>RECORD_TRACE=true</code> on the server to record one.
        </p>
      )}
    </section>
  );
}
