import type { JudgeEvidence, JudgeVideoFallbackReason } from "@silly-rabbit/shared";

const FALLBACK_REASON_LABELS: Record<JudgeVideoFallbackReason, string> = {
  no_video: "no video was recorded for this run",
  video_over_cap: "the recording is larger than the judge video size cap",
  video_unreadable: "the recording could not be read from disk",
  model_without_video_support: "the judge model does not accept video input",
  provider_rejected_video: "the provider rejected the video, so the judge retried without it",
};

const MEBIBYTE = 1024 * 1024;

function describeSize(bytes: number): string {
  return `${(bytes / MEBIBYTE).toFixed(1)} MiB`;
}

function describeStills(evidence: JudgeEvidence): string {
  return evidence.stillsAttached ? "the end-state screenshot plus the accessibility-tree diff" : "the accessibility-tree diff only";
}

export function JudgeEvidencePanel({ evidence }: { evidence: JudgeEvidence }) {
  return (
    <section className="judge-evidence" aria-label="Judge evidence">
      <h3>Judge evidence</h3>
      {evidence.mode === "video" ? (
        <p>
          The judge watched the session recording{evidence.model ? ` (${evidence.model}` : ""}
          {evidence.model && evidence.videoBytes !== undefined ? `, ${describeSize(evidence.videoBytes)})` : evidence.model ? ")" : ""}.
        </p>
      ) : (
        <p>
          The judge evaluated stills: {describeStills(evidence)}
          {evidence.fallbackReason ? ` — video fallback: ${FALLBACK_REASON_LABELS[evidence.fallbackReason]}` : ""}.
        </p>
      )}
    </section>
  );
}
