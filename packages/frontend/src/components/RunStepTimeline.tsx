import type { Run, RunStep } from "@silly-rabbit/shared";
import { useRef, useState } from "react";
import { formatDateTime } from "../lib/formatDateTime.js";
import { formatVideoOffset } from "../lib/formatVideoOffset.js";
import { isTerminalStatus } from "../lib/queries.js";
import { StepScreenshotDialog } from "./StepScreenshotDialog.js";
import { StepThumbnail } from "./StepThumbnail.js";

function describeErrors(step: RunStep): string | undefined {
  const parts: string[] = [];
  if (step.consoleErrorCount > 0) {
    parts.push(`${step.consoleErrorCount} console error${step.consoleErrorCount === 1 ? "" : "s"}`);
  }
  if (step.httpErrorCount > 0) {
    parts.push(`${step.httpErrorCount} HTTP error${step.httpErrorCount === 1 ? "" : "s"}`);
  }
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

function describeLiveActivity(status: Run["status"], phase: Run["phase"]): string {
  if (status === "PENDING") {
    return "Waiting to start…";
  }
  return phase === "JUDGING" ? "Judging findings…" : "Exploring the next page…";
}

interface RunStepTimelineProps {
  runId: string;
  steps: RunStep[];
  status: Run["status"];
  phase?: Run["phase"];
  onSeek?: (step: RunStep) => void;
  activeStepIndex?: number;
}

function StepSummary({ step, errors, seekOffsetMs }: { step: RunStep; errors: string | undefined; seekOffsetMs: number | undefined }) {
  return (
    <>
      <span className="run-timeline__index">{step.index + 1}</span>
      <span className="run-timeline__body">
        <span className="run-timeline__title">{step.title || step.url}</span>
        <span className="run-timeline__meta">
          {step.url} · {formatDateTime(step.observedAt)}
          {errors && <strong className="run-timeline__errors"> · {errors}</strong>}
        </span>
      </span>
      {seekOffsetMs !== undefined && <span className="run-timeline__offset">{formatVideoOffset(seekOffsetMs)}</span>}
    </>
  );
}

export function RunStepTimeline(props: RunStepTimelineProps) {
  const { runId, steps, status, phase, onSeek, activeStepIndex } = props;
  const isLive = !isTerminalStatus(status);
  const liveLabel = describeLiveActivity(status, phase);
  const [previewStep, setPreviewStep] = useState<RunStep | undefined>();
  const triggerReference = useRef<HTMLButtonElement>(null);

  function openPreview(step: RunStep, trigger: HTMLButtonElement): void {
    triggerReference.current = trigger;
    setPreviewStep(step);
  }

  function closePreview(): void {
    setPreviewStep(undefined);
    triggerReference.current?.focus();
  }

  return (
    <section className="run-timeline" aria-label="Step timeline">
      <h3>Step timeline</h3>
      {steps.length === 0 && !isLive && <p>No steps were recorded for this run.</p>}
      <ol className="run-timeline__list" aria-live="polite">
        {steps.map((step) => {
          const errors = describeErrors(step);
          const seekOffsetMs = onSeek ? step.videoOffsetMs : undefined;
          const isActive = step.index === activeStepIndex;
          return (
            <li key={step.index} className={`run-timeline__step${isActive ? " run-timeline__step--active" : ""}`}>
              {onSeek && seekOffsetMs !== undefined ? (
                <button
                  type="button"
                  className="run-timeline__main run-timeline__seek"
                  aria-current={isActive ? "step" : undefined}
                  aria-label={`Step ${step.index + 1}, ${step.title || step.url}. Jump to ${formatVideoOffset(seekOffsetMs)} in the recording`}
                  onClick={() => onSeek(step)}>
                  <StepSummary step={step} errors={errors} seekOffsetMs={seekOffsetMs} />
                </button>
              ) : (
                <div className="run-timeline__main">
                  <StepSummary step={step} errors={errors} seekOffsetMs={undefined} />
                </div>
              )}
              {step.hasScreenshot && <StepThumbnail runId={runId} step={step} onOpen={openPreview} />}
              {step.blockedActions && step.blockedActions.length > 0 && (
                <ul className="run-timeline__blocked" aria-label={`Blocked actions on step ${step.index + 1}`}>
                  {step.blockedActions.map((blocked) => (
                    <li key={`${blocked.description}-${blocked.reason}`}>
                      Blocked {blocked.description}: {blocked.reason}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
        {isLive && (
          <li className="run-timeline__step run-timeline__step--pending">
            <span className="run-timeline__index">…</span>
            <span className="run-timeline__body">{liveLabel}</span>
          </li>
        )}
      </ol>
      {previewStep && <StepScreenshotDialog runId={runId} step={previewStep} onClose={closePreview} />}
    </section>
  );
}
