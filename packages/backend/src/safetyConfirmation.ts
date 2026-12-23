import type { SafetyCheckEvent } from "@silly-rabbit/explorer";
import type { Run, SafetyConfirmDecision, SafetyPause, SafetyPauseResolution } from "@silly-rabbit/shared";
import dayjs from "dayjs";
import type { RunRepo } from "./repos/runRepo.js";
import { openSafetyGate, type SafetyGateOutcome } from "./safetyGate.js";

export const DEFAULT_SAFETY_CONFIRM_TIMEOUT_MS = 15 * 60 * 1000;

export interface SafetyConfirmationDeps {
  runRepo: RunRepo;
  safetyConfirmTimeoutMs?: number;
}

const RESOLUTION_BY_OUTCOME: Partial<Record<SafetyGateOutcome, SafetyPauseResolution>> = {
  approve: "approved",
  abort: "aborted",
  timed_out: "timed_out",
};

export async function requestSafetyConfirmation(
  run: Pick<Run, "id">,
  event: SafetyCheckEvent,
  deps: SafetyConfirmationDeps,
): Promise<SafetyConfirmDecision> {
  const timeoutMs = deps.safetyConfirmTimeoutMs ?? DEFAULT_SAFETY_CONFIRM_TIMEOUT_MS;
  const pausedAt = dayjs();
  const pause: SafetyPause = {
    providerId: event.providerId,
    model: event.model,
    checks: [...event.checks],
    pausedAt: pausedAt.toDate(),
    expiresAt: pausedAt.add(timeoutMs, "millisecond").toDate(),
  };

  const gate = openSafetyGate(run.id, timeoutMs);
  const paused = await deps.runRepo.markAwaitingSafetyConfirmation(run.id, pause).catch(() => false);
  if (!paused) {
    gate.discard();
    return "abort";
  }

  const outcome = await gate.outcome;
  const resolution = RESOLUTION_BY_OUTCOME[outcome];
  if (resolution) {
    await deps.runRepo.resolveSafetyPause(run.id, resolution);
  }
  return outcome === "approve" ? "approve" : "abort";
}

export function parseSafetyConfirmTimeoutMs(raw: string | undefined): number {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return DEFAULT_SAFETY_CONFIRM_TIMEOUT_MS;
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`SAFETY_CONFIRM_TIMEOUT_MS must be a positive integer number of milliseconds, got "${trimmed}"`);
  }
  return parsed;
}
