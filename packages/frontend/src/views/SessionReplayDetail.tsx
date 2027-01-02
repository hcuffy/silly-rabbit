import { useNavigate } from "react-router";
import type { SessionRecordingStep } from "@silly-rabbit/shared";
import { FindingCard } from "../components/FindingCard.js";
import { RunArtifactLinks } from "../components/RunArtifactLinks.js";
import { RunLifecycleControls } from "../components/RunLifecycleControls.js";
import { TriageStatus } from "../components/TriageStatus.js";
import { StatusBadge } from "../components/StatusBadge.js";
import { StatusIcon } from "../components/StatusIcon.js";
import { formatDateTime } from "../lib/formatDateTime.js";
import { useCycle } from "../lib/cycleQueries.js";
import { isTerminalStatus } from "../lib/queries.js";
import { useSessionReplayRunDetail } from "../lib/sessionReplayQueries.js";
import { useFindingTriage } from "../lib/useFindingTriage.js";

function describeStep(step: SessionRecordingStep): string {
  const target = step.selectorStrategy === "role" ? step.accessibleName : step.cssSelector;
  if (step.action === "navigate") {
    return `Navigate to ${step.value}`;
  }
  if (step.action === "press") {
    return `Press ${step.value} on "${target}"`;
  }
  if (step.action === "check") {
    return `${step.value === "true" ? "Check" : "Uncheck"} "${target}"`;
  }
  if (step.action === "select") {
    return `Select "${step.values?.join(", ")}" in "${target}"`;
  }
  if (step.action === "upload") {
    return `Upload "${step.values?.join(", ")}" to "${target}"`;
  }
  if (step.action === "fill") {
    return `Fill "${target}" with "${step.value}"`;
  }
  return `Click "${target}"`;
}

export function SessionReplayDetail({ runId }: { runId: string }) {
  const navigate = useNavigate();
  const runQuery = useSessionReplayRunDetail(runId);
  const triage = useFindingTriage(runId, runQuery.data?.findings ?? []);
  const cycleQuery = useCycle(runQuery.data?.cycleId);

  if (runQuery.isPending) {
    return <p>Loading session-replay run…</p>;
  }
  if (!runQuery.data) {
    return (
      <p className="form-error" role="alert">
        Failed to load session-replay run: {runQuery.error.message}
      </p>
    );
  }

  const run = runQuery.data;
  const headerText =
    run.cycleId && run.replayRunNumber !== undefined ? `${cycleQuery.data?.name ?? "…"}, Replay ${run.replayRunNumber}` : "Session replay detail";

  return (
    <section className="session-replay-detail">
      <h2>{headerText}</h2>
      <p>
        <StatusIcon status={run.status} /> <StatusBadge status={run.status} /> — mode: {run.replayMode}
      </p>
      <p>Session: {run.sessionId}</p>
      {run.error && <p className="form-error">{run.error}</p>}
      <p>
        Started: {formatDateTime(run.startedAt)}
        {run.completedAt && <> · Completed: {formatDateTime(run.completedAt)}</>}
      </p>
      <p className="finding-stats">
        {run.summary.stepsExecuted} executed · {run.summary.stepsDrifted} drifted · {run.summary.stepsErrored} errored
        {run.summary.stepsSkipped ? ` · ${run.summary.stepsSkipped} skipped (redacted password)` : ""}
      </p>
      {run.error && (
        <p className="form-error" role="alert">
          Error: {run.error}
        </p>
      )}

      <RunArtifactLinks runId={run.id} findings={run.findings} isFinished={isTerminalStatus(run.status)} />

      <RunLifecycleControls
        run={{ id: run.id, sessionReplay: true, status: run.status }}
        deleteConfirmation="Delete this replay run and its findings? This cannot be undone."
        onDeleted={() => void navigate("/session-replay/runs")}
      />
      <TriageStatus triage={triage} />

      <h3>Steps</h3>
      <ol className="session-replay-detail__steps">
        {run.steps.map((step, index) => (
          <li key={index}>{describeStep(step)}</li>
        ))}
      </ol>

      <h3>Findings</h3>
      {run.findings.length === 0 && <p>No findings yet.</p>}
      {run.findings.length > 0 && (
        <ul className="finding-list">
          {run.findings.map((finding) => (
            <FindingCard
              key={finding.id}
              finding={finding}
              onFeedback={(verdict) => triage.submitFeedback(finding.id, verdict)}
              feedbackPending={triage.pendingFindingId === finding.id}
              onAcceptBaseline={() => triage.acceptBaseline(finding.id)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
