import type { SafetyConfirmDecision } from "@silly-rabbit/shared";

export type SafetyGateOutcome = SafetyConfirmDecision | "timed_out" | "cancelled";

export interface OpenSafetyGate {
  outcome: Promise<SafetyGateOutcome>;
  discard: () => void;
}

interface PendingGate {
  settle: (outcome: SafetyGateOutcome) => void;
}

const pendingGates = new Map<string, PendingGate>();

export function openSafetyGate(runId: string, timeoutMs: number): OpenSafetyGate {
  let settle: (outcome: SafetyGateOutcome) => void = () => {};
  const outcome = new Promise<SafetyGateOutcome>((resolve) => {
    settle = resolve;
  });
  const timer = setTimeout(() => settleSafetyGate(runId, "timed_out"), timeoutMs);
  timer.unref();
  const gate: PendingGate = {
    settle: (result) => {
      clearTimeout(timer);
      settle(result);
    },
  };
  pendingGates.set(runId, gate);
  return {
    outcome,
    discard: () => {
      if (pendingGates.get(runId) === gate) {
        pendingGates.delete(runId);
      }
      clearTimeout(timer);
    },
  };
}

export function hasPendingSafetyGate(runId: string): boolean {
  return pendingGates.has(runId);
}

export function settleSafetyGate(runId: string, outcome: SafetyGateOutcome): boolean {
  const gate = pendingGates.get(runId);
  if (!gate) {
    return false;
  }
  pendingGates.delete(runId);
  gate.settle(outcome);
  return true;
}
