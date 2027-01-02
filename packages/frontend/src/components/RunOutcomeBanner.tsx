import type { Finding, RunStep } from "@silly-rabbit/shared";
import { summarizeRunOutcome, type RunOutcome } from "../lib/runOutcome.js";

const VERDICT_LABELS: Record<RunOutcome["verdict"], string> = { passed: "Passed", failed: "Failed", flaky: "Flaky" };

interface RunOutcomeBannerProps {
  steps: readonly RunStep[];
  findings: readonly Finding[];
}

export function RunOutcomeBanner({ steps, findings }: RunOutcomeBannerProps) {
  const outcome = summarizeRunOutcome(steps, findings);
  return (
    <section className={`run-outcome run-outcome--${outcome.verdict}`} aria-label="Run result">
      <strong>{VERDICT_LABELS[outcome.verdict]}</strong>
      <span>
        {outcome.failingFindings} failing {outcome.failingFindings === 1 ? "finding" : "findings"}
      </span>
      {steps.length > 0 && (
        <span>
          Pages: {outcome.passedSteps} passed · {outcome.failedSteps} failed · {outcome.flakySteps} flaky
        </span>
      )}
    </section>
  );
}
