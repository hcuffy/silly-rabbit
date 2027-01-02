import type { Finding } from "@silly-rabbit/shared";
import { RENDER_STALL_RULE } from "./baselineReadiness.js";
import { ERROR_ALERT_RULE } from "./errorAlerts.js";
import { addOccurrence } from "./recurrence.js";

export interface StaleScreenFindingsInput {
  existingFindings: readonly Finding[];
  dedupKeysByScreen: ReadonlyMap<string, ReadonlySet<string>>;
  passedScreenIds: ReadonlySet<string>;
  comparedScreenIds: ReadonlySet<string>;
  runId: string;
  now: Date;
}

function wasRechecked(finding: Finding, input: StaleScreenFindingsInput): boolean {
  if (finding.origin !== undefined && finding.origin !== "charter") {
    return false;
  }
  if (finding.type === "STATE_DIVERGENCE" || finding.audit?.rule === RENDER_STALL_RULE) {
    return input.comparedScreenIds.has(finding.screenId);
  }
  const isObservedType =
    finding.audit?.rule === ERROR_ALERT_RULE || finding.type === "CONSOLE_ERROR" || finding.type === "HTTP_ERROR" || finding.type === "BLANK_SCREEN";
  return isObservedType && input.passedScreenIds.has(finding.screenId);
}

export function resolveStaleScreenFindings(input: StaleScreenFindingsInput): Finding[] {
  const { existingFindings, dedupKeysByScreen, runId, now } = input;
  return existingFindings
    .filter(
      (prior) =>
        (prior.status === "NEW" || prior.status === "RECURRING") &&
        wasRechecked(prior, input) &&
        !dedupKeysByScreen.get(prior.screenId)?.has(prior.dedupKey),
    )
    .map((prior) => ({ ...addOccurrence(prior, runId), status: "RESOLVED" as const, updatedAt: now }));
}
