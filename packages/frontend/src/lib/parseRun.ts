import { RunSchema, type Run } from "@silly-rabbit/shared";
import { reviveDates } from "./reviveDates.js";

export const RUN_DATE_KEYS = ["startedAt", "finishedAt"] as const;
const RUN_STEP_DATE_KEYS = ["observedAt"] as const;
const AUTH_OUTCOME_DATE_KEYS = ["checkedAt", "storageStateCapturedAt"] as const;
const SAFETY_PAUSE_DATE_KEYS = ["pausedAt", "expiresAt", "resolvedAt"] as const;

function reviveNested(raw: unknown, dateKeys: readonly string[]): unknown {
  return raw && typeof raw === "object" ? reviveDates(raw as Record<string, unknown>, dateKeys) : raw;
}

export function reviveAuthOutcome(raw: unknown): unknown {
  return reviveNested(raw, AUTH_OUTCOME_DATE_KEYS);
}

export function parseRun(raw: unknown): Run {
  const revived = reviveDates(raw as Record<string, unknown>, RUN_DATE_KEYS);
  const steps = Array.isArray(revived.steps) ? revived.steps.map((step) => reviveNested(step, RUN_STEP_DATE_KEYS)) : revived.steps;
  const authOutcome = reviveAuthOutcome(revived.authOutcome);
  const safetyPause = reviveNested(revived.safetyPause, SAFETY_PAUSE_DATE_KEYS);
  return RunSchema.parse({ ...revived, steps, authOutcome, safetyPause });
}
