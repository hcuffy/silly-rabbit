import { MAX_SAFETY_CHECK_TEXT_CHARACTERS, MAX_SAFETY_CHECKS_PER_PAUSE, type SafetyCheckDetail } from "@silly-rabbit/shared";
import { z } from "zod";

const FALLBACK_MESSAGE = "The provider requires a human to confirm before the agent continues.";

const PendingChecksSchema = z.array(z.object({ id: z.string().optional(), code: z.string().optional(), message: z.string().optional() })).nullish();

const CarrierSchema = z.object({ pending_safety_checks: PendingChecksSchema });

const SafetyCheckEnvelopeSchema = CarrierSchema.extend({
  choices: z.array(CarrierSchema.extend({ message: CarrierSchema.optional() })).nullish(),
  output: z.array(CarrierSchema).nullish(),
});

function normalizeCheck(check: { id?: string; code?: string; message?: string }): SafetyCheckDetail {
  return {
    ...(check.id === undefined ? {} : { id: check.id.slice(0, 200) }),
    ...(check.code === undefined ? {} : { code: check.code.slice(0, 200) }),
    message: (check.message ?? check.code ?? FALLBACK_MESSAGE).slice(0, MAX_SAFETY_CHECK_TEXT_CHARACTERS),
  };
}

export function extractPendingSafetyChecks(raw: unknown): SafetyCheckDetail[] {
  const parsed = SafetyCheckEnvelopeSchema.safeParse(raw);
  if (!parsed.success) {
    return [];
  }
  const { pending_safety_checks: rootChecks, choices, output } = parsed.data;
  const carriers = [
    rootChecks,
    ...(choices ?? []).flatMap((choice) => [choice.pending_safety_checks, choice.message?.pending_safety_checks]),
    ...(output ?? []).map((item) => item.pending_safety_checks),
  ];
  return carriers
    .flatMap((checks) => checks ?? [])
    .map(normalizeCheck)
    .slice(0, MAX_SAFETY_CHECKS_PER_PAUSE);
}
