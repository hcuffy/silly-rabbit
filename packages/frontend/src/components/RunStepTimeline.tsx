import type { Run, RunStep } from "@silly-rabbit/shared";
import { formatDateTime } from "../lib/formatDateTime.js";
import { isTerminalStatus } from "../lib/queries.js";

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

export function RunStepTimeline({ steps, status }: { steps: RunStep[]; status: Run["status"] }) {
  const isLive = !isTerminalStatus(status);

  return (
    <section className="run-timeline" aria-label="Step timeline">
      <h3>Step timeline</h3>
      {steps.length === 0 && !isLive && <p>No steps were recorded for this run.</p>}
      <ol className="run-timeline__list" aria-live="polite">
        {steps.map((step) => {
          const errors = describeErrors(step);
          return (
            <li key={step.index} className="run-timeline__step">
              <span className="run-timeline__index">{step.index + 1}</span>
              <span className="run-timeline__body">
                <span className="run-timeline__title">{step.title || step.url}</span>
                <span className="run-timeline__meta">
                  {step.url} · {formatDateTime(step.observedAt)}
                  {errors && <strong className="run-timeline__errors"> · {errors}</strong>}
                </span>
                {step.blockedActions && step.blockedActions.length > 0 && (
                  <ul className="run-timeline__blocked" aria-label={`Blocked actions on step ${step.index + 1}`}>
                    {step.blockedActions.map((blocked) => (
                      <li key={`${blocked.description}-${blocked.reason}`}>
                        Blocked {blocked.description}: {blocked.reason}
                      </li>
                    ))}
                  </ul>
                )}
              </span>
            </li>
          );
        })}
        {isLive && (
          <li className="run-timeline__step run-timeline__step--pending">
            <span className="run-timeline__index">…</span>
            <span className="run-timeline__body">{status === "PENDING" ? "Waiting to start…" : "Exploring the next page…"}</span>
          </li>
        )}
      </ol>
    </section>
  );
}
