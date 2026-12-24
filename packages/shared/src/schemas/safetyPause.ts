import { z } from "zod";
import { ProviderIdSchema } from "./llmRouting.js";

export const MAX_SAFETY_CHECKS_PER_PAUSE = 20;
export const MAX_SAFETY_CHECK_TEXT_CHARACTERS = 2000;

export const SAFETY_PAUSE_RESOLUTIONS = ["approved", "aborted", "timed_out", "cancelled"] as const;
export const SAFETY_CONFIRM_DECISIONS = ["approve", "abort"] as const;

export const SafetyCheckDetailSchema = z.object({
  id: z.string().max(200).optional(),
  code: z.string().max(200).optional(),
  message: z.string().max(MAX_SAFETY_CHECK_TEXT_CHARACTERS),
});

export const SafetyPauseResolutionSchema = z.enum(SAFETY_PAUSE_RESOLUTIONS);
export const SafetyConfirmDecisionSchema = z.enum(SAFETY_CONFIRM_DECISIONS);

export const SafetyPauseSchema = z.object({
  providerId: ProviderIdSchema,
  model: z.string(),
  checks: z.array(SafetyCheckDetailSchema).min(1).max(MAX_SAFETY_CHECKS_PER_PAUSE),
  pausedAt: z.date(),
  expiresAt: z.date().optional(),
  resolution: SafetyPauseResolutionSchema.optional(),
  resolvedAt: z.date().optional(),
});

export const SafetyConfirmBodySchema = z.strictObject({ decision: SafetyConfirmDecisionSchema });

export type SafetyCheckDetail = z.infer<typeof SafetyCheckDetailSchema>;
export type SafetyPauseResolution = z.infer<typeof SafetyPauseResolutionSchema>;
export type SafetyConfirmDecision = z.infer<typeof SafetyConfirmDecisionSchema>;
export type SafetyPause = z.infer<typeof SafetyPauseSchema>;
export type SafetyConfirmBody = z.infer<typeof SafetyConfirmBodySchema>;
