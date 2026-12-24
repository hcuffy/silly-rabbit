import { ProviderSafetyCheckError, type SafetyCheckAcknowledgement } from "@silly-rabbit/engine";
import type { ProviderId, SafetyCheckDetail, SafetyConfirmDecision } from "@silly-rabbit/shared";

export const MAX_SAFETY_PAUSES_PER_TURN = 3;

export interface SafetyCheckEvent {
  providerId: ProviderId;
  model: string;
  checks: readonly SafetyCheckDetail[];
}

export type SafetyCheckGate = (event: SafetyCheckEvent) => Promise<SafetyConfirmDecision>;

export interface SafetyGateCounters {
  raised: number;
}

export type GatedResult<Value> = { kind: "value"; value: Value } | { kind: "aborted"; note: string };

function toAcknowledgements(checks: readonly SafetyCheckDetail[]): SafetyCheckAcknowledgement[] {
  return checks.flatMap((check) => (check.id === undefined ? [] : [{ id: check.id }]));
}

async function askGate(gate: SafetyCheckGate, event: SafetyCheckEvent): Promise<SafetyConfirmDecision> {
  try {
    return await gate(event);
  } catch {
    return "abort";
  }
}

export async function runWithSafetyGate<Value>(
  attempt: (acknowledged: readonly SafetyCheckAcknowledgement[]) => Promise<Value>,
  gate: SafetyCheckGate | undefined,
  counters: SafetyGateCounters,
): Promise<GatedResult<Value>> {
  let acknowledged: readonly SafetyCheckAcknowledgement[] = [];
  for (let pauses = 0; pauses <= MAX_SAFETY_PAUSES_PER_TURN; pauses += 1) {
    try {
      return { kind: "value", value: await attempt(acknowledged) };
    } catch (error) {
      if (!(error instanceof ProviderSafetyCheckError)) {
        throw error;
      }
      counters.raised += 1;
      if (!gate) {
        return { kind: "aborted", note: "the provider raised a safety check and no confirmation channel is available, so the run halted" };
      }
      if (pauses === MAX_SAFETY_PAUSES_PER_TURN) {
        return { kind: "aborted", note: "the provider kept raising safety checks on the same turn, so the run halted" };
      }
      const decision = await askGate(gate, { providerId: error.providerId, model: error.model, checks: error.checks });
      if (decision === "abort") {
        return { kind: "aborted", note: "a human aborted the run at a provider safety check" };
      }
      acknowledged = toAcknowledgements(error.checks);
    }
  }
  return { kind: "aborted", note: "the provider kept raising safety checks on the same turn, so the run halted" };
}
