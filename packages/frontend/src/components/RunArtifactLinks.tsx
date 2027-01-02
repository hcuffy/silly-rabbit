import type { Finding } from "@silly-rabbit/shared";
import { screenshotUrl } from "../lib/apiClient.js";
import { playwrightSpecUrl, runTraceUrl } from "../lib/artifactApiClient.js";
import { useArtifactAvailability } from "../lib/artifactQueries.js";
import { runVideoUrl } from "../lib/runLifecycleApiClient.js";

interface RunArtifactLinksProps {
  runId: string;
  findings: readonly Finding[];
  isFinished: boolean;
}

export function RunArtifactLinks({ runId, findings, isFinished }: RunArtifactLinksProps) {
  const hasVideo = useArtifactAvailability(runVideoUrl(runId), isFinished);
  const hasTrace = useArtifactAvailability(runTraceUrl(runId), isFinished);
  const hasSpec = useArtifactAvailability(playwrightSpecUrl(runId), isFinished);
  const withScreenshot = findings.filter((finding) => finding.screenshotPath);
  if (!hasVideo && !hasTrace && !hasSpec && withScreenshot.length === 0) {
    return null;
  }

  return (
    <nav className="run-artifacts" aria-label="Run artifacts">
      <span>Artifacts:</span>
      {hasVideo && (
        <a href={runVideoUrl(runId)} target="_blank" rel="noreferrer">
          Video
        </a>
      )}
      {hasTrace && (
        <a href={runTraceUrl(runId)} title="Open with: npx playwright show-trace trace.zip" download>
          Trace
        </a>
      )}
      {hasSpec && (
        <a href={playwrightSpecUrl(runId)} download>
          Playwright export
        </a>
      )}
      {withScreenshot.map((finding, index) => (
        <a key={finding.id} href={screenshotUrl(finding.id)} target="_blank" rel="noreferrer">
          Screenshot {index + 1}
        </a>
      ))}
    </nav>
  );
}
