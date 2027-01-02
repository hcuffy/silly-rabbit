import { isActiveFinding, type Finding, type RunStep } from "@silly-rabbit/shared";

export interface RunOutcome {
  verdict: "passed" | "failed" | "flaky";
  passedSteps: number;
  failedSteps: number;
  flakySteps: number;
  failingFindings: number;
}

export function summarizeRunOutcome(steps: readonly RunStep[], findings: readonly Finding[]): RunOutcome {
  const failingFindings = findings.filter(isActiveFinding);
  const failedIndexes = new Set(failingFindings.flatMap((finding) => (finding.stepIndex === undefined ? [] : [finding.stepIndex])));
  const failedSteps = steps.filter((step) => failedIndexes.has(step.index)).length;
  const flakySteps = steps.filter((step) => step.flaky === true && !failedIndexes.has(step.index)).length;
  const cleanVerdict = flakySteps > 0 ? "flaky" : "passed";
  return {
    verdict: failingFindings.length > 0 ? "failed" : cleanVerdict,
    passedSteps: steps.length - failedSteps - flakySteps,
    failedSteps,
    flakySteps,
    failingFindings: failingFindings.length,
  };
}
