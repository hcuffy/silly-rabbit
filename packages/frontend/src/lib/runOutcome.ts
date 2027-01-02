import type { Finding, RunStep } from "@silly-rabbit/shared";
import { isOpenFinding } from "./findingFilters.js";

export interface RunOutcome {
  verdict: "passed" | "failed" | "flaky";
  passedSteps: number;
  failedSteps: number;
  flakySteps: number;
  openFindings: number;
}

export function summarizeRunOutcome(steps: readonly RunStep[], findings: readonly Finding[]): RunOutcome {
  const openFindings = findings.filter(isOpenFinding);
  const failedIndexes = new Set(openFindings.flatMap((finding) => (finding.stepIndex === undefined ? [] : [finding.stepIndex])));
  const failedSteps = steps.filter((step) => failedIndexes.has(step.index)).length;
  const flakySteps = steps.filter((step) => step.flaky === true && !failedIndexes.has(step.index)).length;
  const cleanVerdict = flakySteps > 0 ? "flaky" : "passed";
  return {
    verdict: openFindings.length > 0 ? "failed" : cleanVerdict,
    passedSteps: steps.length - failedSteps - flakySteps,
    failedSteps,
    flakySteps,
    openFindings: openFindings.length,
  };
}
